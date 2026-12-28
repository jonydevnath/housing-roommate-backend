import {
    BookingOutcome,
    BookingStatus,
    ListingStatus,
} from '../../../generated/prisma/enums'
import type { StripeCheckoutSession } from './stripe.client'

export const DEFAULT_PAYMENT_AMOUNTS = {
    CONTACT_ACCESS: '30.00',
    BOOKING_DEPOSIT: '2000.00',
} as const

export const toMinorUnits = (value: string | number | undefined) => {
    if (value === undefined) {
        return null
    }
    const amount = String(value)
    if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(amount)) {
        return null
    }
    const [whole, fraction = ''] = amount.split('.')
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

export const isCompletedPaymentFor = (
    session: StripeCheckoutSession,
    expected: {
        providerPaymentId: string
        paymentId: string
        amount: string
    },
) =>
    session.paymentStatus === 'paid' &&
    session.id === expected.providerPaymentId &&
    session.paymentIntentId !== null &&
    session.paymentIntentId.length > 0 &&
    session.amountMinor === toMinorUnits(expected.amount) &&
    session.currency === 'bdt' &&
    session.localPaymentId === expected.paymentId

export const sumSucceededRefundMinor = (
    refunds: { amountMinor: number; status: string }[],
) => {
    let total = 0
    for (const refund of refunds) {
        if (refund.status !== 'succeeded') {
            continue
        }
        if (!Number.isInteger(refund.amountMinor) || refund.amountMinor < 0) {
            return null
        }
        total += refund.amountMinor
    }
    return total
}

export const getPostRefundState = (
    outcome: BookingOutcome,
    listingExpiresAt: Date,
    now: Date,
) => ({
    bookingStatus:
        outcome === BookingOutcome.RENTED
            ? BookingStatus.COMPLETED
            : BookingStatus.CANCELLED,
    listingStatus:
        outcome === BookingOutcome.NOT_RENTED
            ? listingExpiresAt > now
                ? ListingStatus.ACTIVE
                : ListingStatus.EXPIRED
            : null,
})
