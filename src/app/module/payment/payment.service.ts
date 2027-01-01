import httpStatus from 'http-status'
import type { z } from 'zod'
import { Prisma } from '../../../generated/prisma/client'
import {
    AdminAuditAction,
    AdminAuditEntityType,
    BookingOutcome,
    type BookingOutcomeReason,
    BookingOutcomeSource,
    BookingStatus,
    ContactAccessComplaintReason,
    ContactAccessComplaintStatus,
    DepositMethod,
    EscrowStatus,
    IdentityVerificationStatus,
    ListingStatus,
    PaymentProvider,
    PaymentPurpose,
    PaymentStatus,
    RefundStatus,
    UserStatus,
} from '../../../generated/prisma/enums'
import config from '../../config'
import { prisma } from '../../lib/prisma'
import { HttpError } from '../../utils/httpError'
import { recordAdminAuditEvent } from '../admin/admin.audit'
import { sendTransactionalEmail } from '../notification/email.service'
import { AVAILABILITY_CONFIRMATION_WINDOW_MS } from '../identity-verification/listing/listing.availability'
import {
    StripeClient,
    type StripeCheckoutSession,
    StripeProviderError,
} from './stripe.client'
import {
    getPostRefundState,
    isCompletedPaymentFor,
    sumSucceededRefundMinor,
    toMinorUnits,
} from './payment.rules'
import { PaymentSettingService } from './payment-setting.service'
import type {
    adminContactAccessComplaintsQuerySchema,
    bookingListQuerySchema,
    landlordReactivationReasonSchema,
    outcomeSchema,
    reportContactAccessSchema,
    reviewContactAccessComplaintSchema,
} from './payment.validation'

type OutcomeInput = z.infer<typeof outcomeSchema>
type BookingListQuery = z.infer<typeof bookingListQuerySchema>
type ContactAccessReportInput = z.infer<typeof reportContactAccessSchema>
type AdminContactAccessReportsQuery = z.infer<
    typeof adminContactAccessComplaintsQuerySchema
>
type ReviewContactAccessReportInput = z.infer<
    typeof reviewContactAccessComplaintSchema
>
type LandlordReactivationReason = z.infer<
    typeof landlordReactivationReasonSchema
>

// shortcut: Stripe Checkout expires at most 24 hours after creation, raise this only if Stripe raises that cap.
const PAYMENT_WINDOW_MS = 23 * 60 * 60 * 1000 + 50 * 60 * 1000
const OUTCOME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
const HOST_UNRESPONSIVE_REPORT_DELAY_MS = 3 * 24 * 60 * 60 * 1000
const REFUND_RETRY_MS = 10 * 60 * 1000

const paymentResponseSelect = {
    id: true,
    purpose: true,
    status: true,
    amount: true,
    currency: true,
    refundStatus: true,
    checkoutUrl: true,
    expiresAt: true,
    createdAt: true,
    settledAt: true,
} satisfies Prisma.PaymentSelect

const contactAccessReportSelect = {
    id: true,
    paymentId: true,
    reason: true,
    details: true,
    status: true,
    createdAt: true,
    reviewedAt: true,
    reviewNote: true,
    listing: {
        select: {
            id: true,
            title: true,
            status: true,
            host: { select: { id: true, name: true, email: true } },
        },
    },
    payment: {
        select: {
            id: true,
            amount: true,
            currency: true,
            status: true,
            refundStatus: true,
            settledAt: true,
            providerReference: true,
        },
    },
    reporter: { select: { id: true, name: true, email: true } },
    reviewer: { select: { id: true, name: true, email: true } },
} satisfies Prisma.ContactAccessComplaintSelect

let stripeClient: StripeClient | null = null

const getStripeClient = () => {
    if (stripeClient) {
        return stripeClient
    }
    const { stripe_secret_key, stripe_webhook_secret } = config
    if (!stripe_secret_key || !stripe_webhook_secret) {
        throw new HttpError(
            httpStatus.SERVICE_UNAVAILABLE,
            'Stripe payment configuration is missing',
        )
    }
    stripeClient = new StripeClient(stripe_secret_key, stripe_webhook_secret)
    return stripeClient
}

const getBackendUrl = () => {
    if (!config.backend_url) {
        throw new HttpError(
            httpStatus.SERVICE_UNAVAILABLE,
            'BACKEND_URL is required for Stripe return URLs',
        )
    }
    let backendUrl: URL
    try {
        backendUrl = new URL(config.backend_url)
    } catch {
        throw new HttpError(
            httpStatus.SERVICE_UNAVAILABLE,
            'BACKEND_URL must be a valid absolute URL',
        )
    }
    if (config.node_env === 'production' && backendUrl.protocol !== 'https:') {
        throw new HttpError(
            httpStatus.SERVICE_UNAVAILABLE,
            'BACKEND_URL must use HTTPS in production',
        )
    }
    return backendUrl
}

const requireVerifiedUser = async (userId: string) => {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
            status: true,
            identityVerifications: {
                where: { status: IdentityVerificationStatus.VERIFIED },
                select: { id: true },
                take: 1,
            },
        },
    })
    if (
        !user ||
        user.status !== UserStatus.ACTIVE ||
        user.identityVerifications.length === 0
    ) {
        throw new HttpError(
            httpStatus.FORBIDDEN,
            'An active, identity-verified account is required for payments',
        )
    }
}

const findAvailableListing = async (listingId: string, userId: string) => {
    const listing = await prisma.listing.findFirst({
        where: {
            id: listingId,
            status: ListingStatus.ACTIVE,
            expiresAt: { gt: new Date() },
            availabilityConfirmedAt: {
                gt: new Date(Date.now() - AVAILABILITY_CONFIRMATION_WINDOW_MS),
            },
            host: { is: { status: UserStatus.ACTIVE } },
        },
        select: { id: true, hostId: true },
    })
    if (!listing) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    }
    if (listing.hostId === userId) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'You cannot pay to access or book your own listing',
        )
    }
    return listing
}

const findContactAccess = (userId: string, listingId: string) =>
    prisma.payment.findFirst({
        where: {
            payerId: userId,
            listingId,
            purpose: PaymentPurpose.CONTACT_ACCESS,
            status: PaymentStatus.SUCCEEDED,
        },
        select: { id: true },
    })

const getExistingContactAccessPayment = async (
    userId: string,
    listingId: string,
) => {
    const contactAccessKey = `${userId}:${listingId}`
    const existing = await prisma.payment.findUnique({
        where: { contactAccessKey },
        select: paymentResponseSelect,
    })
    if (!existing) {
        return null
    }
    if (existing.status === PaymentStatus.SUCCEEDED) {
        return { alreadyPaid: true as const, payment: existing }
    }
    if (
        existing.status === PaymentStatus.PENDING &&
        existing.expiresAt &&
        existing.expiresAt > new Date()
    ) {
        if (!existing.checkoutUrl) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The existing payment checkout is still being prepared',
            )
        }
        return { alreadyPaid: false as const, payment: existing }
    }
    throw new HttpError(
        httpStatus.CONFLICT,
        'The previous payment is being reconciled; retry shortly',
    )
}

const releaseReservedListing = async (
    transaction: Prisma.TransactionClient,
    listingId: string,
    now: Date,
) => {
    const listing = await transaction.listing.findUnique({
        where: { id: listingId },
        select: { status: true, expiresAt: true },
    })
    if (!listing || listing.status !== ListingStatus.RESERVED) {
        return
    }
    await transaction.listing.updateMany({
        where: { id: listingId, status: ListingStatus.RESERVED },
        data: {
            status:
                listing.expiresAt > now
                    ? ListingStatus.ACTIVE
                    : ListingStatus.EXPIRED,
        },
    })
}

const failUnsettledPayment = async (
    paymentId: string,
    status: typeof PaymentStatus.FAILED | typeof PaymentStatus.EXPIRED,
) =>
    prisma.$transaction(async (transaction) => {
        const payment = await transaction.payment.findUnique({
            where: { id: paymentId },
            select: { status: true, bookingId: true },
        })
        if (!payment || payment.status !== PaymentStatus.PENDING) {
            return
        }
        const updatedPayment = await transaction.payment.updateMany({
            where: { id: paymentId, status: PaymentStatus.PENDING },
            data: {
                status,
                contactAccessKey: null,
            },
        })
        if (updatedPayment.count !== 1 || !payment.bookingId) {
            return
        }
        const booking = await transaction.booking.findUnique({
            where: { id: payment.bookingId },
            select: { id: true, listingId: true },
        })
        const updatedBooking = await transaction.booking.updateMany({
            where: {
                id: payment.bookingId,
                status: BookingStatus.PENDING,
            },
            data: { status: BookingStatus.CANCELLED, cancelledAt: new Date() },
        })
        if (updatedBooking.count === 1 && booking) {
            await releaseReservedListing(
                transaction,
                booking.listingId,
                new Date(),
            )
        }
    })

const createCheckout = async (paymentId: string) => {
    const client = getStripeClient()
    const backendUrl = getBackendUrl()
    const payment = await prisma.payment.findUniqueOrThrow({
        where: { id: paymentId },
        select: { amount: true, purpose: true },
    })
    const amountMinor = toMinorUnits(payment.amount.toFixed(2))
    if (amountMinor === null) {
        await failUnsettledPayment(paymentId, PaymentStatus.FAILED)
        throw new HttpError(
            httpStatus.CONFLICT,
            'The payment amount cannot be sent to Stripe',
        )
    }
    const expiresAt = new Date(Date.now() + PAYMENT_WINDOW_MS)
    const returnPath = new URL('/api/v1/payments/stripe/return', backendUrl)
    const returnUrl = `${returnPath.origin}${returnPath.pathname}`
    let checkout: StripeCheckoutSession
    try {
        checkout = await client.createCheckoutSession({
            paymentId,
            amountMinor,
            productName:
                payment.purpose === PaymentPurpose.BOOKING_DEPOSIT
                    ? 'Booking deposit'
                    : 'Listing contact access',
            successUrl: `${returnUrl}?session_id={CHECKOUT_SESSION_ID}`,
            cancelUrl: `${returnUrl}?payment_id=${paymentId}&canceled=1`,
            expiresAt,
        })
    } catch (error) {
        if (!(error instanceof StripeProviderError)) {
            throw error
        }
        console.error('Stripe checkout creation failed:', error.message)
        await failUnsettledPayment(paymentId, PaymentStatus.FAILED)
        throw new HttpError(
            httpStatus.BAD_GATEWAY,
            'Stripe could not create the payment checkout',
        )
    }
    const checkoutData = {
        providerPaymentId: checkout.id,
        checkoutUrl: checkout.url,
        expiresAt,
    }
    const saved = await prisma.payment.updateMany({
        where: { id: paymentId, status: PaymentStatus.PENDING },
        data: checkoutData,
    })
    if (saved.count !== 1) {
        await prisma.payment.update({
            where: { id: paymentId },
            data: checkoutData,
        })
        throw new HttpError(
            httpStatus.CONFLICT,
            'The payment was cancelled before checkout became available',
        )
    }
    return prisma.payment.findUniqueOrThrow({
        where: { id: paymentId },
        select: paymentResponseSelect,
    })
}

const createContactAccessPayment = async (
    userId: string,
    listingId: string,
) => {
    getStripeClient()
    getBackendUrl()
    await requireVerifiedUser(userId)
    await findAvailableListing(listingId, userId)

    const previousAccess = await findContactAccess(userId, listingId)
    if (previousAccess) {
        return { alreadyPaid: true, paymentId: previousAccess.id }
    }
    const existing = await getExistingContactAccessPayment(userId, listingId)
    if (existing) {
        return existing.alreadyPaid
            ? { alreadyPaid: true, paymentId: existing.payment.id }
            : { alreadyPaid: false, reused: true, payment: existing.payment }
    }

    const contactAccessKey = `${userId}:${listingId}`
    const amounts = await PaymentSettingService.getPaymentAmounts()
    let payment: { id: string }
    try {
        payment = await prisma.payment.create({
            data: {
                payerId: userId,
                listingId,
                purpose: PaymentPurpose.CONTACT_ACCESS,
                provider: PaymentProvider.STRIPE,
                amount: amounts.CONTACT_ACCESS,
                contactAccessKey,
                expiresAt: new Date(Date.now() + PAYMENT_WINDOW_MS),
            },
            select: { id: true },
        })
    } catch (error) {
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
        ) {
            const concurrent = await getExistingContactAccessPayment(
                userId,
                listingId,
            )
            if (concurrent) {
                return concurrent.alreadyPaid
                    ? {
                          alreadyPaid: true,
                          paymentId: concurrent.payment.id,
                      }
                    : {
                          alreadyPaid: false,
                          reused: true,
                          payment: concurrent.payment,
                      }
            }
        }
        throw error
    }

    const checkout = await createCheckout(payment.id)
    return { alreadyPaid: false, reused: false, payment: checkout }
}

const createContactAccessReport = async (
    reporterId: string,
    input: ContactAccessReportInput,
) => {
    try {
        return await prisma.$transaction(async (transaction) => {
            const payment = await transaction.payment.findFirst({
                where: {
                    id: input.paymentId,
                    payerId: reporterId,
                    purpose: PaymentPurpose.CONTACT_ACCESS,
                },
                select: {
                    id: true,
                    listingId: true,
                    status: true,
                    refundStatus: true,
                    settledAt: true,
                },
            })
            if (!payment?.listingId) {
                throw new HttpError(
                    httpStatus.NOT_FOUND,
                    'Paid contact access was not found',
                )
            }

            const existing =
                await transaction.contactAccessComplaint.findUnique({
                    where: { paymentId: payment.id },
                    select: { id: true, reporterId: true },
                })
            if (existing) {
                if (existing.reporterId !== reporterId) {
                    throw new HttpError(
                        httpStatus.NOT_FOUND,
                        'Report not found',
                    )
                }
                return transaction.contactAccessComplaint.findUniqueOrThrow({
                    where: { id: existing.id },
                    select: contactAccessReportSelect,
                })
            }
            if (
                payment.status !== PaymentStatus.SUCCEEDED ||
                payment.refundStatus !== RefundStatus.NOT_REQUESTED
            ) {
                throw new HttpError(
                    httpStatus.CONFLICT,
                    'Only a settled, non-refunded contact payment can be reported',
                )
            }
            const now = new Date()
            if (
                input.reason ===
                    ContactAccessComplaintReason.HOST_UNRESPONSIVE &&
                (!payment.settledAt ||
                    now.getTime() - payment.settledAt.getTime() <
                        HOST_UNRESPONSIVE_REPORT_DELAY_MS)
            ) {
                throw new HttpError(
                    httpStatus.BAD_REQUEST,
                    'Report an unresponsive host after 3 days from payment settlement',
                )
            }
            const listing = await transaction.listing.findUnique({
                where: { id: payment.listingId },
                select: { status: true },
            })
            if (!listing) {
                throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
            }
            const existingOpenReport =
                await transaction.contactAccessComplaint.findFirst({
                    where: {
                        listingId: payment.listingId,
                        status: {
                            in: [
                                ContactAccessComplaintStatus.PENDING_REVIEW,
                                ContactAccessComplaintStatus.REFUND_PENDING,
                            ],
                        },
                    },
                    select: { listingWasActive: true },
                })
            const listingWasActive =
                listing.status === ListingStatus.ACTIVE ||
                existingOpenReport?.listingWasActive === true
            const report = await transaction.contactAccessComplaint.create({
                data: {
                    paymentId: payment.id,
                    listingId: payment.listingId,
                    reporterId,
                    reason: input.reason,
                    details: input.details,
                    listingWasActive,
                },
                select: contactAccessReportSelect,
            })
            if (listing.status === ListingStatus.ACTIVE) {
                const hidden = await transaction.listing.updateMany({
                    where: {
                        id: payment.listingId,
                        status: ListingStatus.ACTIVE,
                    },
                    data: { status: ListingStatus.SUSPENDED },
                })
                if (hidden.count !== 1) {
                    throw new HttpError(
                        httpStatus.CONFLICT,
                        'The listing changed before the complaint was filed',
                    )
                }
            }
            return report
        })
    } catch (error) {
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
        ) {
            const existing = await prisma.contactAccessComplaint.findUnique({
                where: { paymentId: input.paymentId },
                select: { id: true, reporterId: true },
            })
            if (existing?.reporterId === reporterId) {
                return prisma.contactAccessComplaint.findUniqueOrThrow({
                    where: { id: existing.id },
                    select: contactAccessReportSelect,
                })
            }
        }
        throw error
    }
}

const createBookingPayment = async (userId: string, listingId: string) => {
    getStripeClient()
    getBackendUrl()
    await requireVerifiedUser(userId)
    const listing = await findAvailableListing(listingId, userId)
    const contactAccess = await findContactAccess(userId, listing.id)
    if (!contactAccess) {
        throw new HttpError(
            httpStatus.FORBIDDEN,
            'Pay the contact access fee before booking this listing',
        )
    }

    const amounts = await PaymentSettingService.getPaymentAmounts()
    const now = new Date()
    const reservation = await prisma.$transaction(async (transaction) => {
        const lockedListing = await transaction.listing.updateMany({
            where: {
                id: listing.id,
                status: ListingStatus.ACTIVE,
                expiresAt: { gt: now },
                availabilityConfirmedAt: {
                    gt: new Date(
                        now.getTime() - AVAILABILITY_CONFIRMATION_WINDOW_MS,
                    ),
                },
            },
            data: { status: ListingStatus.RESERVED },
        })
        if (lockedListing.count !== 1) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'This listing is no longer available',
            )
        }
        const booking = await transaction.booking.create({
            data: {
                renterId: userId,
                listingId: listing.id,
                status: BookingStatus.PENDING,
                depositAmount: amounts.BOOKING_DEPOSIT,
                depositMethod: DepositMethod.PLATFORM,
                contactUnlockedAt: now,
            },
            select: { id: true },
        })
        const payment = await transaction.payment.create({
            data: {
                payerId: userId,
                listingId: listing.id,
                bookingId: booking.id,
                purpose: PaymentPurpose.BOOKING_DEPOSIT,
                provider: PaymentProvider.STRIPE,
                amount: amounts.BOOKING_DEPOSIT,
                expiresAt: new Date(Date.now() + PAYMENT_WINDOW_MS),
            },
            select: { id: true },
        })
        return { bookingId: booking.id, paymentId: payment.id }
    })

    const payment = await createCheckout(reservation.paymentId)
    return { bookingId: reservation.bookingId, payment }
}

const completeRefund = async (paymentId: string, refundTrxId?: string) =>
    prisma.$transaction(async (transaction) => {
        const payment = await transaction.payment.findUnique({
            where: { id: paymentId },
            select: {
                status: true,
                refundStatus: true,
                purpose: true,
                bookingId: true,
            },
        })
        if (
            !payment ||
            payment.status === PaymentStatus.REFUNDED ||
            payment.refundStatus === RefundStatus.SUCCEEDED
        ) {
            return
        }
        const updated = await transaction.payment.updateMany({
            where: {
                id: paymentId,
                status: PaymentStatus.SUCCEEDED,
                refundStatus: RefundStatus.PENDING,
            },
            data: {
                status: PaymentStatus.REFUNDED,
                refundStatus: RefundStatus.SUCCEEDED,
                refundTrxId,
                escrowStatus:
                    payment.purpose === PaymentPurpose.BOOKING_DEPOSIT
                        ? EscrowStatus.REFUNDED_TO_RENTER
                        : EscrowStatus.NOT_APPLICABLE,
            },
        })
        if (updated.count !== 1) {
            return
        }
        if (!payment.bookingId) {
            await transaction.contactAccessComplaint.updateMany({
                where: {
                    paymentId,
                    status: ContactAccessComplaintStatus.REFUND_PENDING,
                },
                data: { status: ContactAccessComplaintStatus.REFUNDED },
            })
            return
        }

        const booking = await transaction.booking.findUnique({
            where: { id: payment.bookingId },
            select: {
                status: true,
                outcome: true,
                listingId: true,
                listing: { select: { expiresAt: true } },
            },
        })
        if (!booking || booking.status !== BookingStatus.REFUND_PENDING) {
            return
        }

        const now = new Date()
        if (!booking.outcome) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'A refund-pending booking has no recorded outcome',
            )
        }
        const { bookingStatus, listingStatus } = getPostRefundState(
            booking.outcome,
            booking.listing.expiresAt,
            now,
        )
        await transaction.booking.updateMany({
            where: {
                id: payment.bookingId,
                status: BookingStatus.REFUND_PENDING,
            },
            data: {
                status: bookingStatus,
                ...(bookingStatus === BookingStatus.CANCELLED
                    ? { cancelledAt: now }
                    : {}),
            },
        })
        if (listingStatus) {
            await transaction.listing.updateMany({
                where: {
                    id: booking.listingId,
                    status: ListingStatus.RESERVED,
                },
                data: {
                    status: listingStatus,
                    ...(listingStatus === ListingStatus.ACTIVE
                        ? {
                              availabilityConfirmedAt: null,
                              availabilityReminderSentAt: null,
                              availabilityReminderClaimedAt: null,
                          }
                        : {}),
                },
            })
        }
    })

const processRefund = async (paymentId: string) => {
    const payment = await prisma.payment.findUnique({
        where: { id: paymentId },
        select: {
            id: true,
            status: true,
            purpose: true,
            amount: true,
            providerPaymentId: true,
            providerReference: true,
            providerMaxRefundableAmount: true,
            refundStatus: true,
            refundAttemptedAt: true,
        },
    })
    if (
        !payment ||
        payment.status !== PaymentStatus.SUCCEEDED ||
        payment.refundStatus !== RefundStatus.PENDING ||
        !payment.providerPaymentId ||
        !payment.providerReference
    ) {
        return
    }
    const now = new Date()
    const previousAttemptAt = payment.refundAttemptedAt
    if (
        previousAttemptAt &&
        now.getTime() - previousAttemptAt.getTime() < REFUND_RETRY_MS
    ) {
        return
    }
    const claimed = await prisma.payment.updateMany({
        where: {
            id: paymentId,
            status: PaymentStatus.SUCCEEDED,
            refundStatus: RefundStatus.PENDING,
            OR: [
                { refundAttemptedAt: null },
                {
                    refundAttemptedAt: {
                        lte: new Date(now.getTime() - REFUND_RETRY_MS),
                    },
                },
            ],
        },
        data: { refundAttemptedAt: now },
    })
    if (claimed.count !== 1) {
        return
    }

    const expectedAmount = payment.amount.toFixed(2)
    const expectedMinorAmount = toMinorUnits(expectedAmount)
    if (expectedMinorAmount === null) {
        throw new StripeProviderError('The payment refund amount is invalid')
    }
    const maxRefundableAmount = payment.providerMaxRefundableAmount
        ? toMinorUnits(payment.providerMaxRefundableAmount.toFixed(2))
        : expectedMinorAmount
    if (
        maxRefundableAmount === null ||
        maxRefundableAmount < expectedMinorAmount
    ) {
        throw new StripeProviderError(
            'Stripe reported a refundable amount below the payment amount',
        )
    }

    const client = getStripeClient()
    const refunds = await client.listRefunds(payment.providerReference)
    const completedRefundMinorAmount = sumSucceededRefundMinor(
        refunds.map((refund) => ({
            amountMinor: refund.amount,
            status: refund.status,
        })),
    )
    if (completedRefundMinorAmount === null) {
        throw new StripeProviderError(
            'Stripe returned an invalid completed refund amount',
        )
    }
    const lastRefundTrxId = refunds.find(
        (refund) => refund.status === 'succeeded',
    )?.id
    if (completedRefundMinorAmount >= expectedMinorAmount) {
        await completeRefund(paymentId, lastRefundTrxId)
        return
    }
    if (refunds.some((refund) => refund.status === 'pending')) {
        return
    }

    const remainingMinorAmount =
        expectedMinorAmount - completedRefundMinorAmount
    const refund = await client.refundPayment({
        paymentIntentId: payment.providerReference,
        amountMinor: remainingMinorAmount,
        idempotencyKey: `refund:${payment.id}:${remainingMinorAmount}`,
    })
    if (
        refund.status === 'succeeded' &&
        refund.amount === remainingMinorAmount &&
        completedRefundMinorAmount + remainingMinorAmount >= expectedMinorAmount
    ) {
        await completeRefund(paymentId, refund.id)
    }
}

const tryProcessRefund = async (paymentId: string) => {
    try {
        await processRefund(paymentId)
    } catch (error) {
        if (!(error instanceof StripeProviderError)) {
            throw error
        }
        console.error(
            `Stripe refund remains pending for payment ${paymentId}:`,
            error.message,
        )
    }
}

const getContactAccessReports = async (
    query: AdminContactAccessReportsQuery,
) => {
    const where = { status: query.status }
    const skip = (query.page - 1) * query.limit
    const [data, total] = await prisma.$transaction([
        prisma.contactAccessComplaint.findMany({
            where,
            select: contactAccessReportSelect,
            orderBy: { createdAt: 'asc' },
            skip,
            take: query.limit,
        }),
        prisma.contactAccessComplaint.count({ where }),
    ])
    return {
        data,
        meta: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit),
        },
    }
}

const reviewContactAccessReport = async (
    adminId: string,
    reportId: string,
    input: ReviewContactAccessReportInput,
) => {
    const result = await prisma.$transaction(async (transaction) => {
        const report = await transaction.contactAccessComplaint.findUnique({
            where: { id: reportId },
            select: {
                id: true,
                paymentId: true,
                listingId: true,
                reason: true,
                status: true,
                listingWasActive: true,
                payment: {
                    select: {
                        purpose: true,
                        status: true,
                        refundStatus: true,
                    },
                },
                listing: {
                    select: { status: true, expiresAt: true },
                },
            },
        })
        if (!report) {
            throw new HttpError(
                httpStatus.NOT_FOUND,
                'Contact access report not found',
            )
        }
        if (report.status !== ContactAccessComplaintStatus.PENDING_REVIEW) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'This contact access report has already been reviewed',
            )
        }

        const now = new Date()
        if (input.decision === 'APPROVE_REFUND') {
            if (
                report.payment.purpose !== PaymentPurpose.CONTACT_ACCESS ||
                report.payment.status !== PaymentStatus.SUCCEEDED ||
                report.payment.refundStatus !== RefundStatus.NOT_REQUESTED
            ) {
                throw new HttpError(
                    httpStatus.CONFLICT,
                    'The contact payment is not eligible for a refund',
                )
            }
            const reviewed =
                await transaction.contactAccessComplaint.updateMany({
                    where: {
                        id: reportId,
                        status: ContactAccessComplaintStatus.PENDING_REVIEW,
                    },
                    data: {
                        status: ContactAccessComplaintStatus.REFUND_PENDING,
                        reviewerId: adminId,
                        reviewNote: input.note ?? null,
                        reviewedAt: now,
                    },
                })
            if (reviewed.count !== 1) {
                throw new HttpError(
                    httpStatus.CONFLICT,
                    'The report changed before review was saved',
                )
            }
            const refund = await transaction.payment.updateMany({
                where: {
                    id: report.paymentId,
                    status: PaymentStatus.SUCCEEDED,
                    refundStatus: RefundStatus.NOT_REQUESTED,
                },
                data: { refundStatus: RefundStatus.PENDING },
            })
            if (refund.count !== 1) {
                throw new HttpError(
                    httpStatus.CONFLICT,
                    'The payment changed before its refund was scheduled',
                )
            }
            if (report.reason === ContactAccessComplaintReason.ALREADY_RENTED) {
                await transaction.listing.updateMany({
                    where: {
                        id: report.listingId,
                        status: {
                            in: [
                                ListingStatus.ACTIVE,
                                ListingStatus.PENDING_REVIEW,
                                ListingStatus.SUSPENDED,
                                ListingStatus.REJECTED,
                            ],
                        },
                    },
                    data: {
                        status: ListingStatus.RENTED,
                        availabilityConfirmedAt: null,
                        availabilityReminderSentAt: null,
                        availabilityReminderClaimedAt: null,
                    },
                })
            } else if (report.listing.status === ListingStatus.ACTIVE) {
                await transaction.listing.updateMany({
                    where: {
                        id: report.listingId,
                        status: ListingStatus.ACTIVE,
                    },
                    data: { status: ListingStatus.SUSPENDED },
                })
            }
            await recordAdminAuditEvent(transaction, {
                adminId,
                entityType: AdminAuditEntityType.CONTACT_ACCESS_COMPLAINT,
                entityId: reportId,
                action: AdminAuditAction.APPROVE,
                fromStatus: ContactAccessComplaintStatus.PENDING_REVIEW,
                toStatus: ContactAccessComplaintStatus.REFUND_PENDING,
                note: input.note,
            })
            return { paymentId: report.paymentId }
        }

        const reviewed = await transaction.contactAccessComplaint.updateMany({
            where: {
                id: reportId,
                status: ContactAccessComplaintStatus.PENDING_REVIEW,
            },
            data: {
                status: ContactAccessComplaintStatus.REJECTED,
                reviewerId: adminId,
                reviewNote: input.note ?? null,
                reviewedAt: now,
            },
        })
        if (reviewed.count !== 1) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The report changed before review was saved',
            )
        }
        const otherOpenReports =
            await transaction.contactAccessComplaint.findFirst({
                where: {
                    listingId: report.listingId,
                    id: { not: reportId },
                    status: {
                        in: [
                            ContactAccessComplaintStatus.PENDING_REVIEW,
                            ContactAccessComplaintStatus.REFUND_PENDING,
                        ],
                    },
                },
                select: { id: true },
            })
        if (
            report.listingWasActive &&
            report.listing.status === ListingStatus.SUSPENDED &&
            report.listing.expiresAt > now &&
            !otherOpenReports
        ) {
            await transaction.listing.updateMany({
                where: {
                    id: report.listingId,
                    status: ListingStatus.SUSPENDED,
                },
                data: {
                    status: ListingStatus.ACTIVE,
                    availabilityConfirmedAt: null,
                    availabilityReminderSentAt: null,
                    availabilityReminderClaimedAt: null,
                },
            })
        }
        await recordAdminAuditEvent(transaction, {
            adminId,
            entityType: AdminAuditEntityType.CONTACT_ACCESS_COMPLAINT,
            entityId: reportId,
            action: AdminAuditAction.REJECT,
            fromStatus: ContactAccessComplaintStatus.PENDING_REVIEW,
            toStatus: ContactAccessComplaintStatus.REJECTED,
            note: input.note,
        })
        return { paymentId: null }
    })

    if (result.paymentId) {
        await tryProcessRefund(result.paymentId)
    }
    return prisma.contactAccessComplaint.findUniqueOrThrow({
        where: { id: reportId },
        select: contactAccessReportSelect,
    })
}

const scheduleBookingRefund = async (
    transaction: Prisma.TransactionClient,
    bookingId: string,
    outcome: BookingOutcome,
    source: BookingOutcomeSource,
    reason?: BookingOutcomeReason,
) => {
    const booking = await transaction.booking.findUnique({
        where: { id: bookingId },
        select: {
            status: true,
            outcome: true,
            outcomeSource: true,
            outcomeReason: true,
            listingId: true,
        },
    })
    if (!booking) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Booking not found')
    }
    if (booking.status === BookingStatus.REFUND_PENDING) {
        if (
            booking.outcome !== outcome ||
            booking.outcomeSource !== source ||
            booking.outcomeReason !== (reason ?? null)
        ) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'A different booking outcome is already being processed',
            )
        }
        const existingPayment = await transaction.payment.findFirst({
            where: {
                bookingId,
                purpose: PaymentPurpose.BOOKING_DEPOSIT,
                status: PaymentStatus.SUCCEEDED,
            },
            select: { id: true },
        })
        return existingPayment?.id
    }
    if (booking.status !== BookingStatus.CONFIRMED) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'Only a confirmed booking can be resolved',
        )
    }

    const now = new Date()
    const updated = await transaction.booking.updateMany({
        where: { id: bookingId, status: BookingStatus.CONFIRMED },
        data: {
            status: BookingStatus.REFUND_PENDING,
            outcome,
            outcomeSource: source,
            outcomeReason: reason ?? null,
            outcomeReportedAt: now,
        },
    })
    if (updated.count !== 1) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'The booking changed before its outcome was recorded',
        )
    }
    if (outcome === BookingOutcome.RENTED) {
        const updatedListing = await transaction.listing.updateMany({
            where: {
                id: booking.listingId,
                status: ListingStatus.RESERVED,
            },
            data: { status: ListingStatus.RENTED },
        })
        if (updatedListing.count !== 1) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The listing is no longer reserved for this booking',
            )
        }
    }
    const payment = await transaction.payment.findFirst({
        where: {
            bookingId,
            purpose: PaymentPurpose.BOOKING_DEPOSIT,
            status: PaymentStatus.SUCCEEDED,
        },
        select: { id: true },
    })
    if (!payment) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'The confirmed booking has no settled deposit payment',
        )
    }
    await transaction.payment.updateMany({
        where: {
            id: payment.id,
            status: PaymentStatus.SUCCEEDED,
            refundStatus: RefundStatus.NOT_REQUESTED,
        },
        data: { refundStatus: RefundStatus.PENDING },
    })
    return payment.id
}

const getBookingView = (bookingId: string, renterId: string) =>
    prisma.booking.findFirst({
        where: { id: bookingId, renterId },
        select: {
            id: true,
            status: true,
            outcome: true,
            outcomeSource: true,
            outcomeReason: true,
            outcomeReportedAt: true,
            outcomeDeadline: true,
            depositAmount: true,
            contactUnlockedAt: true,
            requestedAt: true,
            confirmedAt: true,
            cancelledAt: true,
            listing: {
                select: {
                    id: true,
                    title: true,
                    status: true,
                    expiresAt: true,
                    city: { select: { name: true } },
                },
            },
            payments: {
                where: { purpose: PaymentPurpose.BOOKING_DEPOSIT },
                select: {
                    id: true,
                    status: true,
                    refundStatus: true,
                    amount: true,
                    currency: true,
                },
                take: 1,
            },
        },
    })

const submitBookingOutcome = async (
    renterId: string,
    bookingId: string,
    input: OutcomeInput,
) => {
    const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        select: { renterId: true },
    })
    if (!booking || booking.renterId !== renterId) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Booking not found')
    }
    const paymentId = await prisma.$transaction((transaction) =>
        scheduleBookingRefund(
            transaction,
            bookingId,
            input.outcome,
            BookingOutcomeSource.RENTER,
        ),
    )
    if (paymentId) {
        await tryProcessRefund(paymentId)
    }
    return getBookingView(bookingId, renterId)
}

const getMyBookings = async (renterId: string, query: BookingListQuery) => {
    const where = { renterId }
    const skip = (query.page - 1) * query.limit
    const [data, total] = await prisma.$transaction([
        prisma.booking.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            skip,
            take: query.limit,
            select: {
                id: true,
                status: true,
                outcome: true,
                outcomeDeadline: true,
                depositAmount: true,
                createdAt: true,
                listing: {
                    select: {
                        id: true,
                        title: true,
                        status: true,
                        city: { select: { name: true } },
                    },
                },
                payments: {
                    where: { purpose: PaymentPurpose.BOOKING_DEPOSIT },
                    select: {
                        status: true,
                        refundStatus: true,
                    },
                    take: 1,
                },
            },
        }),
        prisma.booking.count({ where }),
    ])
    return {
        data,
        meta: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit),
        },
    }
}

const getPayment = async (userId: string, paymentId: string) => {
    const payment = await prisma.payment.findFirst({
        where: { id: paymentId, payerId: userId },
        select: paymentResponseSelect,
    })
    if (!payment) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Payment not found')
    }
    return payment
}

const getListingContact = async (userId: string, listingId: string) => {
    const access = await findContactAccess(userId, listingId)
    if (!access) {
        throw new HttpError(
            httpStatus.FORBIDDEN,
            'Complete the contact access payment to view these details',
        )
    }
    const listing = await prisma.listing.findFirst({
        where: {
            id: listingId,
            host: { is: { status: UserStatus.ACTIVE } },
            OR: [
                { status: ListingStatus.RESERVED },
                {
                    status: ListingStatus.ACTIVE,
                    expiresAt: { gt: new Date() },
                },
            ],
        },
        select: {
            id: true,
            address: true,
            googleMapsUrl: true,
            host: {
                select: {
                    id: true,
                    name: true,
                    phone: true,
                    whatsappPhone: true,
                },
            },
        },
    })
    if (!listing) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    }
    return listing
}

const handleLandlordReactivation = async (
    hostId: string,
    listingId: string,
    reason: LandlordReactivationReason | undefined,
) => {
    if (!reason) {
        throw new HttpError(
            httpStatus.BAD_REQUEST,
            'A reason is required to reopen a listing with an active booking',
        )
    }

    const result = await prisma.$transaction(async (transaction) => {
        const listing = await transaction.listing.findFirst({
            where: { id: listingId, hostId, status: ListingStatus.RESERVED },
            select: { id: true, expiresAt: true },
        })
        if (!listing) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'This listing no longer has an active reservation',
            )
        }
        const booking = await transaction.booking.findFirst({
            where: {
                listingId,
                status: {
                    in: [
                        BookingStatus.PENDING,
                        BookingStatus.CONFIRMED,
                        BookingStatus.REFUND_PENDING,
                    ],
                },
            },
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                status: true,
                outcome: true,
                outcomeSource: true,
                outcomeReason: true,
            },
        })
        if (!booking) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The listing has no booking that can be reopened',
            )
        }

        if (booking.status === BookingStatus.CONFIRMED) {
            const paymentId = await scheduleBookingRefund(
                transaction,
                booking.id,
                BookingOutcome.NOT_RENTED,
                BookingOutcomeSource.LANDLORD,
                reason as BookingOutcomeReason,
            )
            return { paymentId, pendingRefund: true }
        }
        if (booking.status === BookingStatus.REFUND_PENDING) {
            if (
                booking.outcome !== BookingOutcome.NOT_RENTED ||
                booking.outcomeSource !== BookingOutcomeSource.LANDLORD ||
                booking.outcomeReason !== reason
            ) {
                throw new HttpError(
                    httpStatus.CONFLICT,
                    'A different booking resolution is already being processed',
                )
            }
            const payment = await transaction.payment.findFirst({
                where: {
                    bookingId: booking.id,
                    purpose: PaymentPurpose.BOOKING_DEPOSIT,
                    status: PaymentStatus.SUCCEEDED,
                },
                select: { id: true },
            })
            return { paymentId: payment?.id, pendingRefund: true }
        }

        const now = new Date()
        const cancelled = await transaction.booking.updateMany({
            where: { id: booking.id, status: BookingStatus.PENDING },
            data: {
                status: BookingStatus.CANCELLED,
                outcome: BookingOutcome.NOT_RENTED,
                outcomeSource: BookingOutcomeSource.LANDLORD,
                outcomeReason: reason as BookingOutcomeReason,
                outcomeReportedAt: now,
                cancelledAt: now,
            },
        })
        if (cancelled.count !== 1) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The booking changed before it could be cancelled',
            )
        }
        await transaction.payment.updateMany({
            where: {
                bookingId: booking.id,
                status: PaymentStatus.PENDING,
            },
            data: {
                status: PaymentStatus.EXPIRED,
                contactAccessKey: null,
            },
        })
        const reopened = await transaction.listing.updateMany({
            where: { id: listingId, status: ListingStatus.RESERVED },
            data:
                listing.expiresAt > now
                    ? {
                          status: ListingStatus.ACTIVE,
                          availabilityConfirmedAt: now,
                          availabilityReminderSentAt: null,
                          availabilityReminderClaimedAt: null,
                      }
                    : {
                          status: ListingStatus.PENDING_REVIEW,
                          expiresAt: new Date(
                              now.getTime() + 3 * 24 * 60 * 60 * 1000,
                          ),
                          reviewedById: null,
                          reviewedAt: null,
                          reviewNote: null,
                          availabilityConfirmedAt: null,
                          availabilityReminderSentAt: null,
                          availabilityReminderClaimedAt: null,
                      },
        })
        if (reopened.count !== 1) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The listing changed before the booking could be cancelled',
            )
        }
        return { paymentId: undefined, pendingRefund: false }
    })

    if (result.paymentId) {
        await tryProcessRefund(result.paymentId)
    }
    const listing = await prisma.listing.findUniqueOrThrow({
        where: { id: listingId },
        select: { id: true, status: true },
    })
    return {
        ...listing,
        reactivationPending: result.pendingRefund,
    }
}

const reactivateListing = async (
    hostId: string,
    listingId: string,
    reason?: LandlordReactivationReason,
) => handleLandlordReactivation(hostId, listingId, reason)

const reactivateRentedListing = async (hostId: string, listingId: string) => {
    const listing = await prisma.listing.findFirst({
        where: { id: listingId, hostId },
        select: { id: true, status: true },
    })
    if (!listing) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    }
    if (listing.status !== ListingStatus.RENTED) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'This listing is not marked as rented',
        )
    }
    const now = new Date()
    const updated = await prisma.listing.updateMany({
        where: {
            id: listingId,
            hostId,
            status: ListingStatus.RENTED,
        },
        data: {
            status: ListingStatus.PENDING_REVIEW,
            expiresAt: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000),
            reviewedById: null,
            reviewedAt: null,
            reviewNote: null,
        },
    })
    if (updated.count !== 1) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'The listing status changed before it could be reactivated',
        )
    }
    return prisma.listing.findFirstOrThrow({
        where: { id: listingId, hostId },
        select: {
            id: true,
            title: true,
            status: true,
            expiresAt: true,
        },
    })
}

const sendDepositPaidEmails = async (paymentId: string) => {
    const payment = await prisma.payment.findUnique({
        where: { id: paymentId },
        select: {
            amount: true,
            booking: {
                select: {
                    renter: { select: { name: true, email: true } },
                    listing: {
                        select: {
                            title: true,
                            host: { select: { name: true, email: true } },
                        },
                    },
                },
            },
        },
    })
    if (!payment?.booking) {
        return
    }
    const { renter, listing } = payment.booking
    const amount = `BDT ${payment.amount.toFixed(2)}`

    const notify = async (to: string, subject: string, text: string) => {
        try {
            await sendTransactionalEmail({ to, subject, text })
        } catch (error) {
            console.error(`Deposit email to ${to} failed:`, error)
        }
    }

    await notify(
        renter.email,
        `Booking deposit paid - ${listing.title}`,
        [
            `Hi ${renter.name},`,
            `Your booking deposit of ${amount} for "${listing.title}" has been paid and your booking is confirmed.`,
            'The host has been notified and will contact you to arrange the next steps.',
        ].join('\n\n'),
    )
    await notify(
        listing.host.email,
        `Booking deposit received - ${listing.title}`,
        [
            `Hi ${listing.host.name},`,
            `${renter.name} has paid the booking deposit of ${amount} for your listing "${listing.title}".`,
            'Your listing is now reserved for this booking. Please contact the tenant to arrange the next steps.',
        ].join('\n\n'),
    )
}

const settleCompletedPayment = async (
    paymentId: string,
    transaction: { paymentIntentId: string; refundableAmount: string },
) => {
    let notifyDepositPaid = false
    const result = await prisma.$transaction(async (dbTransaction) => {
        const payment = await dbTransaction.payment.findUnique({
            where: { id: paymentId },
            select: {
                status: true,
                refundStatus: true,
                purpose: true,
                bookingId: true,
                amount: true,
                providerReference: true,
            },
        })
        if (!payment) {
            throw new HttpError(httpStatus.NOT_FOUND, 'Payment not found')
        }
        if (
            payment.status === PaymentStatus.SUCCEEDED ||
            payment.status === PaymentStatus.REFUNDED
        ) {
            if (
                payment.providerReference &&
                payment.providerReference !== transaction.paymentIntentId
            ) {
                throw new HttpError(
                    httpStatus.CONFLICT,
                    'The payment is linked to a different Stripe transaction',
                )
            }
            return payment.refundStatus === RefundStatus.PENDING
        }
        if (
            !payment.bookingId &&
            payment.purpose === PaymentPurpose.BOOKING_DEPOSIT
        ) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The booking deposit is not linked to a booking',
            )
        }

        const booking = payment.bookingId
            ? await dbTransaction.booking.findUnique({
                  where: { id: payment.bookingId },
                  select: { status: true, listingId: true },
              })
            : null
        if (payment.purpose === PaymentPurpose.BOOKING_DEPOSIT && !booking) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The booking deposit is not linked to a booking',
            )
        }
        const listing =
            booking?.status === BookingStatus.PENDING
                ? await dbTransaction.listing.findUnique({
                      where: { id: booking.listingId },
                      select: { status: true },
                  })
                : null
        const canConfirmBooking =
            payment.purpose === PaymentPurpose.BOOKING_DEPOSIT &&
            booking?.status === BookingStatus.PENDING &&
            listing?.status === ListingStatus.RESERVED

        const updatedPayment = await dbTransaction.payment.updateMany({
            where: {
                id: paymentId,
                status: {
                    in: [
                        PaymentStatus.PENDING,
                        PaymentStatus.FAILED,
                        PaymentStatus.EXPIRED,
                    ],
                },
            },
            data: {
                status: PaymentStatus.SUCCEEDED,
                providerReference: transaction.paymentIntentId,
                providerMaxRefundableAmount: transaction.refundableAmount,
                settledAt: new Date(),
                escrowStatus: canConfirmBooking
                    ? EscrowStatus.HELD
                    : payment.purpose === PaymentPurpose.BOOKING_DEPOSIT
                      ? EscrowStatus.HELD
                      : EscrowStatus.NOT_APPLICABLE,
                ...(!canConfirmBooking &&
                payment.purpose === PaymentPurpose.BOOKING_DEPOSIT
                    ? { refundStatus: RefundStatus.PENDING }
                    : {}),
            },
        })
        if (updatedPayment.count !== 1) {
            const current = await dbTransaction.payment.findUniqueOrThrow({
                where: { id: paymentId },
                select: {
                    status: true,
                    refundStatus: true,
                    providerReference: true,
                },
            })
            if (
                (current.status === PaymentStatus.SUCCEEDED ||
                    current.status === PaymentStatus.REFUNDED) &&
                current.providerReference === transaction.paymentIntentId
            ) {
                return current.refundStatus === RefundStatus.PENDING
            }
            throw new HttpError(
                httpStatus.CONFLICT,
                'The payment changed before Stripe confirmation was saved',
            )
        }

        if (canConfirmBooking && payment.bookingId) {
            const now = new Date()
            const confirmed = await dbTransaction.booking.updateMany({
                where: {
                    id: payment.bookingId,
                    status: BookingStatus.PENDING,
                },
                data: {
                    status: BookingStatus.CONFIRMED,
                    depositMethod: DepositMethod.PLATFORM,
                    confirmedAt: now,
                    outcomeDeadline: new Date(
                        now.getTime() + OUTCOME_WINDOW_MS,
                    ),
                },
            })
            if (confirmed.count !== 1) {
                await dbTransaction.payment.updateMany({
                    where: {
                        id: paymentId,
                        status: PaymentStatus.SUCCEEDED,
                    },
                    data: { refundStatus: RefundStatus.PENDING },
                })
                return true
            }
            notifyDepositPaid = true
            return false
        }
        if (payment.purpose === PaymentPurpose.BOOKING_DEPOSIT) {
            if (
                payment.bookingId &&
                booking?.status === BookingStatus.PENDING &&
                !canConfirmBooking
            ) {
                await dbTransaction.booking.updateMany({
                    where: {
                        id: payment.bookingId,
                        status: BookingStatus.PENDING,
                    },
                    data: {
                        status: BookingStatus.CANCELLED,
                        cancelledAt: new Date(),
                    },
                })
            }
            return true
        }
        return false
    })
    if (result) {
        await tryProcessRefund(paymentId)
    }
    if (notifyDepositPaid) {
        await sendDepositPaidEmails(paymentId)
    }
}

const paymentStatusSelect = {
    id: true,
    amount: true,
    status: true,
    refundStatus: true,
    providerPaymentId: true,
} satisfies Prisma.PaymentSelect

const readPaymentStatus = (paymentId: string) =>
    prisma.payment.findUniqueOrThrow({
        where: { id: paymentId },
        select: {
            id: true,
            status: true,
            refundStatus: true,
        },
    })

const retrieveStripeSession = async (sessionId: string) => {
    try {
        return await getStripeClient().retrieveSession(sessionId)
    } catch (error) {
        if (!(error instanceof StripeProviderError)) {
            throw error
        }
        throw new HttpError(
            httpStatus.BAD_GATEWAY,
            'Could not verify the Stripe payment',
        )
    }
}

const applyStripeSession = async (
    payment: {
        id: string
        amount: { toFixed(digits: number): string }
        providerPaymentId: string
    },
    session: StripeCheckoutSession,
    action: 'confirm' | 'cancel' | 'expire',
) => {
    if (session.id !== payment.providerPaymentId) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'Stripe payment details do not match this payment',
        )
    }
    if (session.paymentStatus === 'paid') {
        if (
            !isCompletedPaymentFor(session, {
                providerPaymentId: payment.providerPaymentId,
                paymentId: payment.id,
                amount: payment.amount.toFixed(2),
            }) ||
            !session.paymentIntentId
        ) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'Stripe payment details do not match this payment',
            )
        }
        const refundableMinor =
            session.refundableAmountMinor ?? session.amountMinor
        if (refundableMinor === null) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'Stripe payment details do not match this payment',
            )
        }
        await settleCompletedPayment(payment.id, {
            paymentIntentId: session.paymentIntentId,
            refundableAmount: (refundableMinor / 100).toFixed(2),
        })
        return
    }
    if (action === 'cancel') {
        await failUnsettledPayment(payment.id, PaymentStatus.FAILED)
        return
    }
    if (action === 'expire' || session.status === 'expired') {
        await failUnsettledPayment(payment.id, PaymentStatus.EXPIRED)
    }
}

const processStripeReturn = async (input: {
    session_id?: string
    payment_id?: string
    canceled?: '1'
}) => {
    const payment = input.session_id
        ? await prisma.payment.findUnique({
              where: { providerPaymentId: input.session_id },
              select: paymentStatusSelect,
          })
        : await prisma.payment.findUnique({
              where: { id: input.payment_id },
              select: paymentStatusSelect,
          })
    if (!payment?.providerPaymentId) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Stripe payment not found')
    }
    if (
        payment.status === PaymentStatus.SUCCEEDED ||
        payment.status === PaymentStatus.REFUNDED
    ) {
        return {
            id: payment.id,
            status: payment.status,
            refundStatus: payment.refundStatus,
        }
    }
    const session = await retrieveStripeSession(payment.providerPaymentId)
    await applyStripeSession(
        { ...payment, providerPaymentId: payment.providerPaymentId },
        session,
        input.canceled === '1' ? 'cancel' : 'confirm',
    )
    return readPaymentStatus(payment.id)
}

const processStripeWebhook = async (
    payload: Buffer,
    signature: string | undefined,
) => {
    let event: { type: string; sessionId: string | null }
    try {
        event = getStripeClient().parseWebhook(payload, signature)
    } catch (error) {
        if (!(error instanceof StripeProviderError)) {
            throw error
        }
        throw new HttpError(httpStatus.UNAUTHORIZED, 'Invalid Stripe webhook')
    }
    if (!event.sessionId) {
        return { received: true as const }
    }
    const payment = await prisma.payment.findUnique({
        where: { providerPaymentId: event.sessionId },
        select: paymentStatusSelect,
    })
    if (
        !payment?.providerPaymentId ||
        payment.status === PaymentStatus.SUCCEEDED ||
        payment.status === PaymentStatus.REFUNDED
    ) {
        return { received: true as const }
    }
    const session = await retrieveStripeSession(payment.providerPaymentId)
    await applyStripeSession(
        { ...payment, providerPaymentId: payment.providerPaymentId },
        session,
        event.type === 'checkout.session.expired' ||
            event.type === 'checkout.session.async_payment_failed'
            ? 'expire'
            : 'cancel',
    )
    return { received: true as const }
}

const expirePaymentAfterProviderCheck = async (paymentId: string) => {
    const payment = await prisma.payment.findUnique({
        where: { id: paymentId },
        select: paymentStatusSelect,
    })
    if (payment?.status !== PaymentStatus.PENDING) {
        return
    }
    if (!payment.providerPaymentId) {
        await failUnsettledPayment(paymentId, PaymentStatus.EXPIRED)
        return
    }
    const session = await retrieveStripeSession(payment.providerPaymentId)
    if (session.paymentStatus !== 'paid' && session.status === 'open') {
        await failUnsettledPayment(paymentId, PaymentStatus.EXPIRED)
        return
    }
    await applyStripeSession(
        { ...payment, providerPaymentId: payment.providerPaymentId },
        session,
        'expire',
    )
}

const processMaintenance = async () => {
    const now = new Date()
    const expiredPayments = await prisma.payment.findMany({
        where: {
            status: PaymentStatus.PENDING,
            expiresAt: { lte: now },
        },
        select: { id: true },
        take: 25,
        orderBy: { expiresAt: 'asc' },
    })
    for (const payment of expiredPayments) {
        try {
            await expirePaymentAfterProviderCheck(payment.id)
        } catch (error) {
            console.error(
                `Could not reconcile expired payment ${payment.id}:`,
                error,
            )
        }
    }

    const overdueBookings = await prisma.booking.findMany({
        where: {
            status: BookingStatus.CONFIRMED,
            outcomeDeadline: { lte: now },
        },
        select: { id: true },
        take: 25,
        orderBy: { outcomeDeadline: 'asc' },
    })
    for (const booking of overdueBookings) {
        try {
            const paymentId = await prisma.$transaction((transaction) =>
                scheduleBookingRefund(
                    transaction,
                    booking.id,
                    BookingOutcome.NOT_RENTED,
                    BookingOutcomeSource.TIMEOUT,
                ),
            )
            if (paymentId) {
                await tryProcessRefund(paymentId)
            }
        } catch (error) {
            console.error(
                `Could not resolve overdue booking ${booking.id}:`,
                error,
            )
        }
    }

    const pendingRefunds = await prisma.payment.findMany({
        where: {
            status: PaymentStatus.SUCCEEDED,
            refundStatus: RefundStatus.PENDING,
            OR: [
                { refundAttemptedAt: null },
                {
                    refundAttemptedAt: {
                        lte: new Date(now.getTime() - REFUND_RETRY_MS),
                    },
                },
            ],
        },
        select: { id: true },
        take: 25,
        orderBy: { refundAttemptedAt: 'asc' },
    })
    for (const payment of pendingRefunds) {
        await tryProcessRefund(payment.id)
    }
}

export const PaymentService = {
    createContactAccessPayment,
    createContactAccessReport,
    createBookingPayment,
    getPayment,
    getListingContact,
    getMyBookings,
    getBookingView,
    submitBookingOutcome,
    processStripeReturn,
    processStripeWebhook,
    getContactAccessReports,
    reviewContactAccessReport,
    handleLandlordReactivation: reactivateListing,
    reactivateRentedListing,
    processMaintenance,
}
