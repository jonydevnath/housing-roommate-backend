import httpStatus from 'http-status'
import type { z } from 'zod'
import { Prisma } from '../../../../generated/prisma/client'
import {
    AdminAuditEntityType,
    type HouseholdType,
    IdentityVerificationStatus,
    ListingStatus,
    type ListingType,
    UserStatus,
} from '../../../../generated/prisma/enums'
import config from '../../../config'
import { deleteCloudinaryImage } from '../../../lib/cloudinary'
import { prisma } from '../../../lib/prisma'
import { HttpError } from '../../../utils/httpError'
import { recordAdminAuditEvent } from '../../admin/admin.audit'
import { getListingModerationAction } from '../../admin/admin.rules'
import { sendTransactionalEmail } from '../../notification/email.service'
import { PaymentService } from '../../payment/payment.service'
import {
    AVAILABILITY_CONFIRMATION_WINDOW_MS,
    AVAILABILITY_REMINDER_AFTER_MS,
    AVAILABILITY_REMINDER_CLAIM_MS,
} from './listing.availability'
import { canCreateListing } from './listing.permissions'
import type {
    addListingImageSchema,
    adminListingsQuerySchema,
    createListingSchema,
    favoriteQuerySchema,
    listingQuerySchema,
    myListingsQuerySchema,
    reactivateListingSchema,
    reviewListingSchema,
    reviewQueueQuerySchema,
    updateListingSchema,
} from './listing.validation'

type CreateListingInput = z.infer<typeof createListingSchema>
type AdminListingsQuery = z.infer<typeof adminListingsQuerySchema>
type UpdateListingInput = z.infer<typeof updateListingSchema>
type ListingQuery = z.infer<typeof listingQuerySchema>
type MyListingsQuery = z.infer<typeof myListingsQuerySchema>
type ReviewInput = z.infer<typeof reviewListingSchema>
type ReviewQueueQuery = z.infer<typeof reviewQueueQuerySchema>
type FavoriteQuery = z.infer<typeof favoriteQuerySchema>
type ReactivationInput = z.infer<typeof reactivateListingSchema>

const publicListingSelect = {
    id: true,
    title: true,
    description: true,
    type: true,
    audience: true,
    monthlyRent: true,
    depositAmount: true,
    bedrooms: true,
    bathrooms: true,
    availableFrom: true,
    createdAt: true,
    host: {
        select: {
            id: true,
            name: true,
            avatarUrl: true,
        },
    },
    city: {
        select: {
            id: true,
            name: true,
            region: true,
            countryCode: true,
        },
    },
    images: {
        select: {
            id: true,
            url: true,
            publicId: true,
            category: true,
            position: true,
        },
        orderBy: { position: 'asc' },
    },
} as const

const managementListingSelect = {
    ...publicListingSelect,
    address: true,
    googleMapsUrl: true,
    status: true,
    expiresAt: true,
    availabilityConfirmedAt: true,
    reviewedAt: true,
    reviewNote: true,
} as const

const getFreshAvailabilityWhere = (): Prisma.ListingWhereInput => ({
    availabilityConfirmedAt: {
        gt: new Date(Date.now() - AVAILABILITY_CONFIRMATION_WINDOW_MS),
    },
})

const adminListingSelect = {
    ...managementListingSelect,
    host: {
        select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            whatsappPhone: true,
            roles: true,
            status: true,
            identityVerifications: {
                select: { status: true, verifiedAt: true },
                orderBy: { createdAt: 'desc' },
                take: 1,
            },
        },
    },
} as const

type ListingFilters = ListingQuery | MyListingsQuery | AdminListingsQuery

const getWhereFilters = (query: ListingFilters): Prisma.ListingWhereInput => ({
    ...(query.cityId ? { cityId: query.cityId } : {}),
    ...(query.type ? { type: query.type as ListingType } : {}),
    ...(query.audience ? { audience: query.audience as HouseholdType } : {}),
    ...(query.minRent || query.maxRent
        ? {
              monthlyRent: {
                  ...(query.minRent ? { gte: query.minRent } : {}),
                  ...(query.maxRent ? { lte: query.maxRent } : {}),
              },
          }
        : {}),
    ...(query.q
        ? {
              OR: [
                  { title: { contains: query.q, mode: 'insensitive' } },
                  { description: { contains: query.q, mode: 'insensitive' } },
                  { address: { contains: query.q, mode: 'insensitive' } },
                  {
                      city: {
                          name: { contains: query.q, mode: 'insensitive' },
                      },
                  },
              ],
          }
        : {}),
    ...('status' in query && query.status ? { status: query.status } : {}),
})

const getOrderBy = (
    query: ListingFilters,
): Prisma.ListingOrderByWithRelationInput[] =>
    query.sortBy === 'monthlyRent'
        ? [{ monthlyRent: query.sortOrder }, { createdAt: 'desc' }]
        : [{ createdAt: query.sortOrder }]

const getPublicListings = async (query: ListingQuery) => {
    const where: Prisma.ListingWhereInput = {
        ...getWhereFilters(query),
        ...getFreshAvailabilityWhere(),
        status: ListingStatus.ACTIVE,
        expiresAt: { gt: new Date() },
        host: { is: { status: UserStatus.ACTIVE } },
    }
    const skip = (query.page - 1) * query.limit
    const [data, total] = await prisma.$transaction([
        prisma.listing.findMany({
            where,
            select: publicListingSelect,
            orderBy: getOrderBy(query),
            skip,
            take: query.limit,
        }),
        prisma.listing.count({ where }),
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

const getPublicListing = async (id: string) => {
    const listing = await prisma.listing.findFirst({
        where: {
            id,
            ...getFreshAvailabilityWhere(),
            status: ListingStatus.ACTIVE,
            expiresAt: { gt: new Date() },
            host: { is: { status: UserStatus.ACTIVE } },
        },
        select: publicListingSelect,
    })

    if (!listing) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    }
    return listing
}

const getMyListings = async (hostId: string, query: MyListingsQuery) => {
    const where: Prisma.ListingWhereInput = {
        ...getWhereFilters(query),
        hostId,
        ...(query.status ? { status: query.status } : {}),
    }
    const skip = (query.page - 1) * query.limit
    const [data, total] = await prisma.$transaction([
        prisma.listing.findMany({
            where,
            select: managementListingSelect,
            orderBy: getOrderBy(query),
            skip,
            take: query.limit,
        }),
        prisma.listing.count({ where }),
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

const getMyFavorites = async (userId: string, query: FavoriteQuery) => {
    const where: Prisma.FavoriteWhereInput = {
        userId,
        listing: {
            is: {
                ...getFreshAvailabilityWhere(),
                status: ListingStatus.ACTIVE,
                expiresAt: { gt: new Date() },
                host: { is: { status: UserStatus.ACTIVE } },
            },
        },
    }
    const skip = (query.page - 1) * query.limit
    const [data, total] = await prisma.$transaction([
        prisma.favorite.findMany({
            where,
            select: {
                id: true,
                createdAt: true,
                listing: { select: publicListingSelect },
            },
            orderBy: { createdAt: 'desc' },
            skip,
            take: query.limit,
        }),
        prisma.favorite.count({ where }),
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

const addFavorite = async (userId: string, listingId: string) => {
    const listing = await prisma.listing.findFirst({
        where: {
            id: listingId,
            ...getFreshAvailabilityWhere(),
            status: ListingStatus.ACTIVE,
            expiresAt: { gt: new Date() },
            host: { is: { status: UserStatus.ACTIVE } },
        },
        select: { id: true },
    })
    if (!listing) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    }

    return prisma.favorite.upsert({
        where: { userId_listingId: { userId, listingId } },
        create: { userId, listingId },
        update: {},
        select: { id: true, listingId: true, createdAt: true },
    })
}

const removeFavorite = async (userId: string, listingId: string) => {
    const result = await prisma.favorite.deleteMany({
        where: { userId, listingId },
    })
    return { removed: result.count > 0 }
}

const getReviewQueue = async (query: ReviewQueueQuery) => {
    const where = { status: ListingStatus.PENDING_REVIEW }
    const skip = (query.page - 1) * query.limit
    const [data, total] = await prisma.$transaction([
        prisma.listing.findMany({
            where,
            select: managementListingSelect,
            orderBy: { createdAt: 'asc' },
            skip,
            take: query.limit,
        }),
        prisma.listing.count({ where }),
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

const getAdminListings = async (query: AdminListingsQuery) => {
    const where = getWhereFilters(query)
    const skip = (query.page - 1) * query.limit
    const [data, total] = await prisma.$transaction([
        prisma.listing.findMany({
            where,
            select: adminListingSelect,
            orderBy: getOrderBy(query),
            skip,
            take: query.limit,
        }),
        prisma.listing.count({ where }),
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

const createListing = async (hostId: string, input: CreateListingInput) => {
    const host = await prisma.user.findUnique({
        where: { id: hostId },
        select: {
            status: true,
            roles: true,
            identityVerifications: {
                where: { status: IdentityVerificationStatus.VERIFIED },
                select: { id: true },
                take: 1,
            },
        },
    })

    if (
        !host ||
        host.status !== UserStatus.ACTIVE ||
        host.identityVerifications.length === 0
    ) {
        throw new HttpError(
            httpStatus.FORBIDDEN,
            'An active, identity-verified account is required to post a listing',
        )
    }
    if (!canCreateListing(host.roles, input.type)) {
        throw new HttpError(
            httpStatus.FORBIDDEN,
            'Landlord access is required to post an entire unit',
        )
    }

    const { images, ...listing } = input
    const now = new Date()
    return prisma.listing.create({
        data: {
            ...listing,
            hostId,
            status: ListingStatus.PENDING_REVIEW,
            expiresAt: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000),
            ...(images
                ? {
                      images: {
                          create: images.map((image, index) => ({
                              ...image,
                              publicId: image.publicId ?? null,
                              position: image.position ?? index,
                          })),
                      },
                  }
                : {}),
        },
        select: managementListingSelect,
    })
}

const addListingImage = async (
    hostId: string,
    listingId: string,
    input: z.infer<typeof addListingImageSchema>,
) => {
    const listing = await prisma.listing.findFirst({
        where: { id: listingId, hostId },
        select: { id: true, status: true },
    })
    if (!listing) throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    if (
        listing.status === ListingStatus.RENTED ||
        listing.status === ListingStatus.RESERVED
    ) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'This listing cannot be edited right now',
        )
    }
    return prisma.listingImage.create({
        data: {
            listingId,
            url: input.url,
            publicId: input.publicId ?? null,
            category: input.category,
            position: input.position ?? 0,
        },
        select: {
            id: true,
            url: true,
            publicId: true,
            category: true,
            position: true,
        },
    })
}

const deleteListingImage = async (
    hostId: string,
    listingId: string,
    imageId: string,
) => {
    const image = await prisma.listingImage.findFirst({
        where: { id: imageId, listingId, listing: { hostId } },
        select: { id: true, publicId: true },
    })
    if (!image) throw new HttpError(httpStatus.NOT_FOUND, 'Image not found')
    if (image.publicId) {
        await deleteCloudinaryImage(image.publicId)
    }
    await prisma.listingImage.delete({ where: { id: image.id } })
    return { id: image.id }
}

const deleteListing = async (hostId: string, id: string) => {
    const listing = await prisma.listing.findFirst({
        where: { id, hostId },
        select: { id: true, images: { select: { publicId: true } } },
    })
    if (!listing) throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    try {
        await prisma.listing.delete({ where: { id } })
    } catch (error) {
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2003'
        ) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'Listing cannot be deleted because it has related records',
            )
        }
        throw error
    }
    // shortcut: Cloudinary cleanup failures are logged after DB delete; add a retry queue when orphaned assets matter.
    for (const image of listing.images) {
        if (!image.publicId) continue
        try {
            await deleteCloudinaryImage(image.publicId)
        } catch (error) {
            console.error(
                'Cloudinary image cleanup failed',
                image.publicId,
                error,
            )
        }
    }
    return { id }
}

const confirmAvailability = async (hostId: string, id: string) => {
    const listing = await prisma.listing.findFirst({
        where: { id, hostId },
        select: { status: true, expiresAt: true },
    })
    if (!listing) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    }
    const now = new Date()
    if (listing.status !== ListingStatus.ACTIVE || listing.expiresAt <= now) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'Only a currently active listing can be reconfirmed',
        )
    }
    const updated = await prisma.listing.updateMany({
        where: {
            id,
            hostId,
            status: ListingStatus.ACTIVE,
            expiresAt: { gt: now },
        },
        data: {
            availabilityConfirmedAt: now,
            availabilityReminderSentAt: null,
            availabilityReminderClaimedAt: null,
        },
    })
    if (updated.count !== 1) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'The listing changed before availability could be confirmed',
        )
    }
    return prisma.listing.findFirstOrThrow({
        where: { id, hostId },
        select: managementListingSelect,
    })
}

const updateListing = async (
    hostId: string,
    id: string,
    input: UpdateListingInput,
) => {
    const listing = await prisma.listing.findFirst({ where: { id, hostId } })
    if (!listing) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    }
    if (listing.status === ListingStatus.RENTED) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'A rented listing cannot be edited',
        )
    }
    if (listing.status === ListingStatus.RESERVED) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'A listing with an active booking cannot be edited',
        )
    }

    const updated = await prisma.listing.updateMany({
        where: {
            id,
            hostId,
            status: { notIn: [ListingStatus.RENTED, ListingStatus.RESERVED] },
        },
        data: {
            ...input,
            status: ListingStatus.PENDING_REVIEW,
            reviewedById: null,
            reviewedAt: null,
            reviewNote: null,
            availabilityConfirmedAt: null,
            availabilityReminderSentAt: null,
            availabilityReminderClaimedAt: null,
        },
    })
    if (updated.count !== 1) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'The listing status changed before it could be edited',
        )
    }
    return prisma.listing.findFirstOrThrow({
        where: { id, hostId },
        select: managementListingSelect,
    })
}

const deactivateListing = async (hostId: string, id: string) => {
    const listing = await prisma.listing.findFirst({ where: { id, hostId } })
    if (!listing) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    }
    if (
        listing.status !== ListingStatus.ACTIVE &&
        listing.status !== ListingStatus.PENDING_REVIEW
    ) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'Only active or pending listings can be deactivated',
        )
    }

    const updated = await prisma.listing.updateMany({
        where: {
            id,
            hostId,
            status: {
                in: [ListingStatus.ACTIVE, ListingStatus.PENDING_REVIEW],
            },
        },
        data: { status: ListingStatus.SUSPENDED },
    })
    if (updated.count !== 1) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'The listing status changed before it could be deactivated',
        )
    }
    return prisma.listing.findFirstOrThrow({
        where: { id, hostId },
        select: managementListingSelect,
    })
}

const reactivateListing = async (
    hostId: string,
    id: string,
    reason?: ReactivationInput['reason'],
) => {
    const listing = await prisma.listing.findFirst({ where: { id, hostId } })
    if (!listing) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    }
    if (listing.status === ListingStatus.RESERVED) {
        return PaymentService.handleLandlordReactivation(hostId, id, reason)
    }
    if (listing.status === ListingStatus.RENTED) {
        return PaymentService.reactivateRentedListing(hostId, id)
    }
    if (
        listing.status !== ListingStatus.SUSPENDED &&
        listing.expiresAt > new Date()
    ) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'Only suspended or expired listings can be reactivated',
        )
    }

    const now = new Date()
    const updated = await prisma.listing.updateMany({
        where: { id, hostId, status: listing.status },
        data: {
            status: ListingStatus.PENDING_REVIEW,
            expiresAt: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000),
            reviewedById: null,
            reviewedAt: null,
            reviewNote: null,
            availabilityConfirmedAt: null,
            availabilityReminderSentAt: null,
            availabilityReminderClaimedAt: null,
        },
    })
    if (updated.count !== 1) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'The listing status changed before it could be reactivated',
        )
    }
    return prisma.listing.findFirstOrThrow({
        where: { id, hostId },
        select: managementListingSelect,
    })
}

const reviewListing = async (adminId: string, id: string, input: ReviewInput) =>
    prisma.$transaction(async (transaction) => {
        const listing = await transaction.listing.findUnique({
            where: { id },
            select: { id: true, status: true },
        })
        if (!listing) {
            throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
        }

        const action = getListingModerationAction(listing.status, input.status)
        if (!action) {
            throw new HttpError(
                httpStatus.CONFLICT,
                listing.status === ListingStatus.RENTED
                    ? 'A rented listing cannot be moderated'
                    : 'This listing cannot transition from its current status',
            )
        }

        const now = new Date()
        const updated = await transaction.listing.updateMany({
            where: { id, status: listing.status },
            data: {
                status: input.status,
                reviewedById: adminId,
                reviewedAt: now,
                reviewNote: input.note ?? null,
                ...(input.status === ListingStatus.ACTIVE
                    ? {
                          availabilityConfirmedAt: now,
                          availabilityReminderSentAt: null,
                          availabilityReminderClaimedAt: null,
                          expiresAt: new Date(
                              now.getTime() + 3 * 24 * 60 * 60 * 1000,
                          ),
                      }
                    : {}),
            },
        })
        if (updated.count !== 1) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The listing status changed before this review was saved',
            )
        }

        const result = await transaction.listing.findUniqueOrThrow({
            where: { id },
            select: managementListingSelect,
        })
        await recordAdminAuditEvent(transaction, {
            adminId,
            entityType: AdminAuditEntityType.LISTING,
            entityId: id,
            action,
            fromStatus: listing.status,
            toStatus: input.status,
            note: input.note,
        })
        return result
    })

let availabilityMaintenanceRunning = false

const processAvailabilityMaintenance = async () => {
    if (
        availabilityMaintenanceRunning ||
        !config.resend_api_key ||
        !config.resend_from_email
    ) {
        return
    }
    availabilityMaintenanceRunning = true
    try {
        const now = new Date()
        const listings = await prisma.listing.findMany({
            where: {
                status: ListingStatus.ACTIVE,
                availabilityConfirmedAt: {
                    lte: new Date(
                        now.getTime() - AVAILABILITY_REMINDER_AFTER_MS,
                    ),
                },
                availabilityReminderSentAt: null,
                OR: [
                    { availabilityReminderClaimedAt: null },
                    {
                        availabilityReminderClaimedAt: {
                            lte: new Date(
                                now.getTime() - AVAILABILITY_REMINDER_CLAIM_MS,
                            ),
                        },
                    },
                ],
            },
            select: {
                id: true,
                title: true,
                availabilityConfirmedAt: true,
                host: { select: { email: true } },
            },
            take: 25,
            orderBy: { availabilityConfirmedAt: 'asc' },
        })
        for (const listing of listings) {
            if (!listing.availabilityConfirmedAt) {
                continue
            }
            const claimedAt = new Date()
            const claim = await prisma.listing.updateMany({
                where: {
                    id: listing.id,
                    status: ListingStatus.ACTIVE,
                    availabilityConfirmedAt: listing.availabilityConfirmedAt,
                    availabilityReminderSentAt: null,
                    OR: [
                        { availabilityReminderClaimedAt: null },
                        {
                            availabilityReminderClaimedAt: {
                                lte: new Date(
                                    claimedAt.getTime() -
                                        AVAILABILITY_REMINDER_CLAIM_MS,
                                ),
                            },
                        },
                    ],
                },
                data: { availabilityReminderClaimedAt: claimedAt },
            })
            if (claim.count !== 1) {
                continue
            }
            try {
                await sendTransactionalEmail({
                    to: listing.host.email,
                    subject: 'Please confirm your listing is still available',
                    text: [
                        `Your listing "${listing.title}" needs an availability confirmation.`,
                        'Sign in to your account and confirm that it is still available.',
                        'Listings not reconfirmed within 72 hours are hidden from public search.',
                    ].join('\n\n'),
                })
            } catch (error) {
                console.error(
                    `Could not send availability reminder for listing ${listing.id}:`,
                    error,
                )
                continue
            }
            await prisma.listing.updateMany({
                where: {
                    id: listing.id,
                    availabilityConfirmedAt: listing.availabilityConfirmedAt,
                    availabilityReminderClaimedAt: claimedAt,
                },
                data: {
                    availabilityReminderSentAt: new Date(),
                    availabilityReminderClaimedAt: null,
                },
            })
        }
    } finally {
        availabilityMaintenanceRunning = false
    }
}

const processExpirationMaintenance = async () => {
    const now = new Date()
    await prisma.listing.updateMany({
        where: {
            status: ListingStatus.ACTIVE,
            expiresAt: { lte: now },
        },
        data: { status: ListingStatus.EXPIRED },
    })
}

export const ListingService = {
    getPublicListings,
    getPublicListing,
    getMyListings,
    getMyFavorites,
    addFavorite,
    removeFavorite,
    getReviewQueue,
    getAdminListings,
    createListing,
    addListingImage,
    deleteListingImage,
    deleteListing,
    confirmAvailability,
    updateListing,
    deactivateListing,
    reactivateListing,
    reviewListing,
    processAvailabilityMaintenance,
    processExpirationMaintenance,
}
