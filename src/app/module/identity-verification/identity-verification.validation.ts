import { z } from 'zod'

export const diditSessionResponseSchema = z.object({
    session_id: z.string().uuid(),
    url: z
        .string()
        .url()
        .refine((value) => value.startsWith('https://')),
    expires_at: z.string().datetime().optional(),
})

export const diditWebhookSchema = z.object({
    event_id: z.string().uuid(),
    webhook_type: z.string(),
    session_id: z.string().uuid().optional(),
    status: z.string(),
    timestamp: z.number().int().positive(),
    created_at: z.number().int().positive(),
    vendor_data: z.string().optional().nullable(),
})
