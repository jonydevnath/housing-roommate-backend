import { z } from 'zod'
import {
    BookingOutcomeReason,
    HouseholdType,
    ListingImageType,
    ListingStatus,
    ListingType,
} from '../../../../generated/prisma/enums'

const money = z
    .union([z.string().trim(), z.number().finite().transform(String)])
    .refine(
        (value) =>
            /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value) &&
            Number(value) > 0,
        {
            message: 'Enter a positive amount with up to two decimal places',
        },
    )

const googleMapsUrl = z
    .string()
    .url()
    .refine((value) => {
        const hostname = URL.canParse(value) ? new URL(value).hostname : ''
        return [
            'google.com',
            'www.google.com',
            'maps.google.com',
            'maps.app.goo.gl',
            'goo.gl',
        ].includes(hostname)
    }, 'Enter a Google Maps link')

const cloudinaryPublicId = z
    .string()
    .trim()
    .regex(/^rentit\/listings\/[A-Za-z0-9._/-]{1,240}$/)

const listingFields = {
    cityId: z.string().uuid(),
    title: z.string().trim().min(3).max(160),
    description: z.string().trim().min(10).max(5000),
    type: z.enum(ListingType),
    audience: z.enum(HouseholdType),
    monthlyRent: money,
    depositAmount: money.nullable().optional(),
    bedrooms: z.number().int().min(0).max(100).nullable().optional(),
    bathrooms: z.number().int().min(0).max(100).nullable().optional(),
    address: z.string().trim().min(5).max(500),
    googleMapsUrl,
    availableFrom: z.coerce.date().nullable().optional(),
}

export const createListingSchema = z
    .object({
        ...listingFields,
        images: z
            .array(
                z
                    .object({
                        url: z.string().url(),
                        publicId: cloudinaryPublicId.optional(),
                        category: z.enum(ListingImageType).optional(),
                        position: z.number().int().min(0).optional(),
                    })
                    .strict(),
            )
            .max(20)
            .optional(),
    })
    .strict()

export const updateListingSchema = z
    .object(listingFields)
    .partial()
    .strict()
    .refine(
        (value) => Object.keys(value).length > 0,
        'Provide at least one listing field to update',
    )

const listingQueryFields = {
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
    cityId: z.string().uuid().optional(),
    type: z.enum(ListingType).optional(),
    audience: z.enum(HouseholdType).optional(),
    minRent: money.optional(),
    maxRent: money.optional(),
    q: z.string().trim().min(1).max(100).optional(),
    sortBy: z.enum(['createdAt', 'monthlyRent']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
}

const rentRangeIsValid = (value: { minRent?: string; maxRent?: string }) =>
    !value.minRent ||
    !value.maxRent ||
    Number(value.minRent) <= Number(value.maxRent)

export const listingQuerySchema = z
    .object(listingQueryFields)
    .strict()
    .refine(rentRangeIsValid, {
        path: ['maxRent'],
        message: 'maxRent must be greater than or equal to minRent',
    })

export const listingIdSchema = z
    .object({
        id: z.string().uuid(),
    })
    .strict()

export const listingImageIdSchema = z
    .object({
        id: z.string().uuid(),
        imageId: z.string().uuid(),
    })
    .strict()

export const addListingImageSchema = z
    .object({
        url: z.string().url(),
        publicId: cloudinaryPublicId.optional(),
        category: z.enum(ListingImageType).optional(),
        position: z.number().int().min(0).optional(),
    })
    .strict()

export const reactivateListingSchema = z
    .object({
        reason: z.enum(BookingOutcomeReason).optional(),
    })
    .strict()

export const reviewListingSchema = z
    .object({
        status: z.enum([
            ListingStatus.ACTIVE,
            ListingStatus.REJECTED,
            ListingStatus.SUSPENDED,
        ]),
        note: z.string().trim().max(1000).optional(),
    })
    .strict()

export const myListingsQuerySchema = z
    .object({
        ...listingQueryFields,
        status: z.enum(ListingStatus).optional(),
    })
    .strict()
    .refine(rentRangeIsValid, {
        path: ['maxRent'],
        message: 'maxRent must be greater than or equal to minRent',
    })

export const adminListingsQuerySchema = z
    .object({
        ...listingQueryFields,
        status: z.enum(ListingStatus).optional(),
    })
    .strict()
    .refine(rentRangeIsValid, {
        path: ['maxRent'],
        message: 'maxRent must be greater than or equal to minRent',
    })

export const reviewQueueQuerySchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(10),
    })
    .strict()

export const favoriteQuerySchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(10),
    })
    .strict()
