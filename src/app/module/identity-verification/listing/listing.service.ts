import httpStatus from 'http-status'
import type { z } from 'zod'
import type { Prisma } from '../../../../generated/prisma/client'
import {
    AdminAuditEntityType,
    type HouseholdType,
    IdentityVerificationStatus,
    ListingStatus,
    type ListingType,
    UserStatus,
} from '../../../../generated/prisma/enums'
import { prisma } from '../../../lib/prisma'
import { HttpError } from '../../../utils/httpError'
import { recordAdminAuditEvent } from '../../admin/admin.audit'
import { getListingModerationAction } from '../../admin/admin.rules'
import { canCreateListing } from './listing.permissions'
import type {
    adminListingsQuerySchema,
    createListingSchema,
    favoriteQuerySchema,
    listingQuerySchema,
    myListingsQuerySchema,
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
    reviewedAt: true,
    reviewNote: true,
} as const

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
            expiresAt: new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000),
            ...(images
                ? {
                      images: {
                          create: images.map((image, index) => ({
                              ...image,
                              position: image.position ?? index,
                          })),
                      },
                  }
                : {}),
        },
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

    return prisma.listing.update({
        where: { id },
        data: {
            ...input,
            status: ListingStatus.PENDING_REVIEW,
            reviewedById: null,
            reviewedAt: null,
            reviewNote: null,
        },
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

    return prisma.listing.update({
        where: { id },
        data: { status: ListingStatus.SUSPENDED },
        select: managementListingSelect,
    })
}

const reactivateListing = async (hostId: string, id: string) => {
    const listing = await prisma.listing.findFirst({ where: { id, hostId } })
    if (!listing) {
        throw new HttpError(httpStatus.NOT_FOUND, 'Listing not found')
    }
    if (listing.status === ListingStatus.RENTED) {
        throw new HttpError(
            httpStatus.CONFLICT,
            'A rented listing cannot be reactivated',
        )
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
    return prisma.listing.update({
        where: { id },
        data: {
            status: ListingStatus.PENDING_REVIEW,
            expiresAt: new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000),
            reviewedById: null,
            reviewedAt: null,
            reviewNote: null,
        },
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
                          expiresAt: new Date(
                              now.getTime() + 10 * 24 * 60 * 60 * 1000,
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
    updateListing,
    deactivateListing,
    reactivateListing,
    reviewListing,
}
