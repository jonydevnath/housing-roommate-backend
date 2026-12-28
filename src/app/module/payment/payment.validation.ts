import { z } from 'zod'
import {
    BookingOutcome,
    ContactAccessComplaintReason,
    ContactAccessComplaintStatus,
} from '../../../generated/prisma/enums'

export const createPaymentSchema = z
    .object({
        listingId: z.string().uuid(),
    })
    .strict()

export const bookingIdSchema = z
    .object({
        id: z.string().uuid(),
    })
    .strict()

export const outcomeSchema = z
    .object({
        outcome: z.enum(BookingOutcome),
    })
    .strict()

export const paymentIdSchema = z
    .object({
        id: z.string().uuid(),
    })
    .strict()

export const reportContactAccessSchema = z
    .object({
        paymentId: z.string().uuid(),
        reason: z.enum(ContactAccessComplaintReason),
        details: z.string().trim().min(1).max(1000).optional(),
    })
    .strict()

export const contactAccessComplaintIdSchema = z
    .object({
        id: z.string().uuid(),
    })
    .strict()

export const adminContactAccessComplaintsQuerySchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(10),
        status: z
            .enum(ContactAccessComplaintStatus)
            .default(ContactAccessComplaintStatus.PENDING_REVIEW),
    })
    .strict()

export const reviewContactAccessComplaintSchema = z
    .object({
        decision: z.enum(['APPROVE_REFUND', 'REJECT']),
        note: z.string().trim().min(1).max(1000).optional(),
    })
    .strict()

export const stripeReturnSchema = z
    .object({
        session_id: z.string().min(1).optional(),
        payment_id: z.string().uuid().optional(),
        canceled: z.literal('1').optional(),
    })
    .strict()
    .refine((value) => value.session_id || value.payment_id, {
        message: 'A Stripe session or payment id is required',
    })

export const bookingListQuerySchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(10),
    })
    .strict()

export const landlordReactivationReasonSchema = z.enum([
    'TENANT_NOT_RESPONDING',
    'TENANT_DOES_NOT_WANT_TO_RENT',
])
