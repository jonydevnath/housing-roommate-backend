import { z } from 'zod'
import { Role } from '../../../generated/prisma/enums'

const accountTypeSchema = z
    .enum([Role.TENANT, Role.LANDLORD])
    .default(Role.TENANT)

export const registerUserSchema = z
    .object({
        name: z.string().trim().min(1).max(100),
        email: z.email(),
        password: z.string().min(1),
        phone: z.string().optional(),
        whatsappPhone: z.string().optional(),
        accountType: accountTypeSchema,
    })
    .strict()

export const googleLoginSchema = z
    .object({
        idToken: z.string().min(1),
        accountType: accountTypeSchema,
    })
    .strict()
