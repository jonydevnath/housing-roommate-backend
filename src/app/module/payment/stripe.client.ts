import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

const WEBHOOK_TOLERANCE_SECONDS = 300

const sessionSchema = z.object({
    id: z.string().min(1),
    url: z.string().url().nullable().optional(),
    status: z.enum(['open', 'complete', 'expired']),
    payment_status: z.enum(['paid', 'unpaid', 'no_payment_required']),
    client_reference_id: z.string().nullable(),
    currency: z.string().nullable(),
    amount_total: z.number().int().nullable(),
    payment_intent: z
        .union([
            z.string().min(1),
            z.object({
                id: z.string().min(1),
                amount_received: z.number().int().nonnegative(),
            }),
        ])
        .nullable(),
})

const refundSchema = z.object({
    id: z.string().min(1),
    amount: z.number().int().nonnegative(),
    status: z.string(),
})

const refundListSchema = z.object({
    data: z.array(refundSchema),
})

const eventSchema = z.object({
    type: z.string(),
    data: z.object({
        object: z
            .object({
                id: z.string().optional(),
                object: z.string().optional(),
            })
            .passthrough(),
    }),
})

export type StripeCheckoutSession = {
    id: string
    url: string | null
    status: 'open' | 'complete' | 'expired'
    paymentStatus: 'paid' | 'unpaid' | 'no_payment_required'
    localPaymentId: string | null
    currency: string | null
    amountMinor: number | null
    paymentIntentId: string | null
    refundableAmountMinor: number | null
}

export type StripeRefund = {
    id: string
    amountMinor: number
    status: string
}

export class StripeProviderError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'StripeProviderError'
    }
}

const toSession = (
    session: z.infer<typeof sessionSchema>,
): StripeCheckoutSession => {
    const intent = session.payment_intent
    return {
        id: session.id,
        url: session.url ?? null,
        status: session.status,
        paymentStatus: session.payment_status,
        localPaymentId: session.client_reference_id,
        currency: session.currency,
        amountMinor: session.amount_total,
        paymentIntentId:
            typeof intent === 'string' ? intent : (intent?.id ?? null),
        refundableAmountMinor:
            typeof intent === 'object' && intent ? intent.amount_received : null,
    }
}

export const verifyStripeSignature = (
    payload: Buffer,
    header: string | undefined,
    secret: string,
    now = Date.now(),
) => {
    if (!header) {
        return false
    }
    let timestamp: string | undefined
    const signatures: string[] = []
    for (const part of header.split(',')) {
        const separator = part.indexOf('=')
        if (separator === -1) {
            continue
        }
        const key = part.slice(0, separator)
        const value = part.slice(separator + 1)
        if (key === 't') {
            timestamp = value
        } else if (key === 'v1' && value) {
            signatures.push(value)
        }
    }
    const timestampSeconds = Number(timestamp)
    if (
        !timestamp ||
        signatures.length === 0 ||
        !Number.isFinite(timestampSeconds) ||
        Math.abs(now / 1000 - timestampSeconds) > WEBHOOK_TOLERANCE_SECONDS
    ) {
        return false
    }
    const expected = createHmac('sha256', secret)
        .update(`${timestamp}.`)
        .update(payload)
        .digest('hex')
    const expectedBuffer = Buffer.from(expected)
    return signatures.some((signature) => {
        const received = Buffer.from(signature)
        return (
            expectedBuffer.length === received.length &&
            timingSafeEqual(expectedBuffer, received)
        )
    })
}

export class StripeClient {
    constructor(
        private readonly secretKey: string,
        private readonly webhookSecret: string,
        private readonly fetcher: typeof fetch = globalThis.fetch,
    ) {}

    async createCheckoutSession(input: {
        paymentId: string
        amountMinor: number
        productName: string
        successUrl: string
        cancelUrl: string
        expiresAt: Date
    }) {
        const body = await this.request(
            'POST',
            'checkout/sessions',
            {
                mode: 'payment',
                // shortcut: opt out of Managed Payments (requires product tax_code); remove if MP is ever enabled for this account.
                'managed_payments[enabled]': 'false',
                client_reference_id: input.paymentId,
                'metadata[paymentId]': input.paymentId,
                success_url: input.successUrl,
                cancel_url: input.cancelUrl,
                'line_items[0][quantity]': '1',
                'line_items[0][price_data][currency]': 'bdt',
                'line_items[0][price_data][unit_amount]': String(
                    input.amountMinor,
                ),
                'line_items[0][price_data][product_data][name]':
                    input.productName,
                expires_at: String(Math.floor(input.expiresAt.getTime() / 1000)),
            },
            `checkout:${input.paymentId}`,
        )
        const session = toSession(this.parse(sessionSchema, body, 'checkout'))
        if (!session.url) {
            throw new StripeProviderError(
                'Stripe returned a checkout session without a URL',
            )
        }
        return session
    }

    async retrieveSession(sessionId: string) {
        const body = await this.request(
            'GET',
            `checkout/sessions/${encodeURIComponent(sessionId)}?expand[]=payment_intent`,
        )
        return toSession(this.parse(sessionSchema, body, 'checkout'))
    }

    async refundPayment(input: {
        paymentIntentId: string
        amountMinor: number
        idempotencyKey: string
    }) {
        const body = await this.request(
            'POST',
            'refunds',
            {
                payment_intent: input.paymentIntentId,
                amount: String(input.amountMinor),
            },
            input.idempotencyKey,
        )
        return this.parse(refundSchema, body, 'refund')
    }

    async listRefunds(paymentIntentId: string) {
        const body = await this.request(
            'GET',
            `refunds?payment_intent=${encodeURIComponent(paymentIntentId)}&limit=100`,
        )
        return this.parse(refundListSchema, body, 'refund list').data
    }

    parseWebhook(payload: Buffer, header: string | undefined) {
        if (!verifyStripeSignature(payload, header, this.webhookSecret)) {
            throw new StripeProviderError('Invalid Stripe webhook signature')
        }
        let json: unknown
        try {
            json = JSON.parse(payload.toString('utf8'))
        } catch {
            throw new StripeProviderError(
                'Stripe returned an invalid webhook body',
            )
        }
        const event = this.parse(eventSchema, json, 'webhook')
        return {
            type: event.type,
            sessionId:
                event.data.object.object === 'checkout.session'
                    ? (event.data.object.id ?? null)
                    : null,
        }
    }

    private async request(
        method: 'GET' | 'POST',
        path: string,
        body?: Record<string, string>,
        idempotencyKey?: string,
    ) {
        let response: Response
        try {
            response = await this.fetcher(`https://api.stripe.com/v1/${path}`, {
                method,
                headers: {
                    authorization: `Bearer ${this.secretKey}`,
                    ...(body
                        ? {
                              'content-type':
                                  'application/x-www-form-urlencoded',
                          }
                        : {}),
                    ...(idempotencyKey
                        ? { 'idempotency-key': idempotencyKey }
                        : {}),
                },
                body: body ? new URLSearchParams(body).toString() : undefined,
                signal: AbortSignal.timeout(30_000),
            })
        } catch (error) {
            const message =
                error instanceof Error && error.name === 'TimeoutError'
                    ? 'Stripe request timed out'
                    : 'Could not connect to Stripe'
            throw new StripeProviderError(message)
        }

        let responseBody: unknown
        try {
            responseBody = await response.json()
        } catch {
            throw new StripeProviderError(
                'Stripe returned an invalid JSON response',
            )
        }
        if (!response.ok) {
            const record = z.record(z.string(), z.unknown()).safeParse(responseBody)
            const error = record.success ? record.data.error : undefined
            const message =
                typeof error === 'object' &&
                error !== null &&
                'message' in error &&
                typeof error.message === 'string'
                    ? error.message
                    : 'Stripe rejected the request'
            throw new StripeProviderError(message)
        }
        return responseBody
    }

    private parse<T extends z.ZodType>(
        schema: T,
        body: unknown,
        operation: string,
    ): z.infer<T> {
        const parsed = schema.safeParse(body)
        if (!parsed.success) {
            throw new StripeProviderError(
                `Stripe returned an invalid ${operation} response`,
            )
        }
        return parsed.data
    }
}
