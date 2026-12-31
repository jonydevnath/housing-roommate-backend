import { z } from 'zod'
import {
    AdminAuditAction,
    AdminAuditEntityType,
    Role,
    UserStatus,
} from '../../../generated/prisma/enums'

const paginationFields = {
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(10),
}

const note = z.string().trim().min(1).max(1000).optional()
const amount = z
    .string()
    .trim()
    .regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/)
    .refine((value) => Number(value) >= 100, {
        message: 'Amount must be at least 100.00 BDT (Stripe minimum charge)',
    })

export const updatePaymentSettingsSchema = z
    .object({
        contactAccessFee: amount.optional(),
        bookingDeposit: amount.optional(),
    })
    .strict()
    .refine(
        (value) =>
            value.contactAccessFee !== undefined ||
            value.bookingDeposit !== undefined,
        { message: 'Provide contactAccessFee or bookingDeposit' },
    )

export const adminUserQuerySchema = z
    .object({
        ...paginationFields,
        status: z.enum(UserStatus).optional(),
        role: z.enum(Role).optional(),
        q: z.string().trim().min(1).max(100).optional(),
    })
    .strict()

export const userIdSchema = z
    .object({
        id: z.string().uuid(),
    })
    .strict()

export const reviewUserSchema = z
    .object({
        status: z.enum([UserStatus.ACTIVE, UserStatus.REJECTED]),
        note,
    })
    .strict()

export const updateUserStatusSchema = z
    .object({
        status: z.enum([UserStatus.ACTIVE, UserStatus.SUSPENDED]),
        note,
    })
    .strict()

export const adminAuditQuerySchema = z
    .object({
        ...paginationFields,
        entityType: z.enum(AdminAuditEntityType).optional(),
        entityId: z.string().uuid().optional(),
        action: z.enum(AdminAuditAction).optional(),
    })
    .strict()

export const citiesQuerySchema = z
    .object({
        ...paginationFields,
        q: z.string().trim().min(1).max(100).optional(),
    })
    .strict()

export const cityIdSchema = z
    .object({
        id: z.string().uuid(),
    })
    .strict()

const countryCode = z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/)
    .transform((value) => value.toUpperCase())

const cityFields = {
    name: z.string().trim().min(1).max(100),
    region: z.string().trim().min(1).max(100).nullable().optional(),
    countryCode: countryCode.optional(),
}

export const createCitySchema = z.object(cityFields).strict()

export const updateCitySchema = z
    .object(cityFields)
    .partial()
    .strict()
    .refine((value) => Object.keys(value).length > 0, {
        message: 'Provide at least one city field to update',
    })
