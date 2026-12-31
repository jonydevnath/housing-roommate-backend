import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { StripeClient, verifyStripeSignature } from './stripe.client'

const secret = 'whsec_test'
const payload = Buffer.from('{"id":"evt_1","type":"checkout.session.completed"}')
const timestamp = String(Math.floor(Date.now() / 1000))

const sign = (body: Buffer) =>
    createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex')

describe('Stripe webhook signature', () => {
    it('accepts a current v1 signature and rejects a mismatch or a stale timestamp', () => {
        const now = Number(timestamp) * 1000
        const header = `t=${timestamp},v1=${sign(payload)}`
        assert.equal(verifyStripeSignature(payload, header, secret, now), true)
        assert.equal(
            verifyStripeSignature(
                payload,
                `t=${timestamp},v1=deadbeef`,
                secret,
                now,
            ),
            false,
        )
        assert.equal(
            verifyStripeSignature(payload, header, secret, now + 301_000),
            false,
        )
    })
})

describe('Stripe client', () => {
    it('creates a BDT checkout session for the local payment amount', async () => {
        const requests: { url: string; body: string; headers: Headers }[] = []
        const client = new StripeClient(secret, 'whsec_webhook', async (input, init) => {
            requests.push({
                url: String(input),
                body: String(init?.body ?? ''),
                headers: new Headers(init?.headers),
            })
            return Response.json({
                id: 'cs_test_1',
                url: 'https://checkout.stripe.com/c/pay/cs_test_1',
                status: 'open',
                payment_status: 'unpaid',
                client_reference_id: 'local-payment-1',
                currency: 'bdt',
                amount_total: 3000,
                payment_intent: null,
            })
        })

        const session = await client.createCheckoutSession({
            paymentId: 'local-payment-1',
            amountMinor: 3000,
            productName: 'Listing contact access',
            successUrl:
                'https://api.example.test/api/v1/payments/stripe/return?session_id={CHECKOUT_SESSION_ID}',
            cancelUrl:
                'https://api.example.test/api/v1/payments/stripe/return?payment_id=local-payment-1&canceled=1',
            expiresAt: new Date('2026-01-02T00:00:00.000Z'),
        })

        assert.equal(session.id, 'cs_test_1')
        assert.equal(requests[0].headers.get('authorization'), `Bearer ${secret}`)
        assert.match(requests[0].body, /unit_amount%5D=3000/)
        assert.match(requests[0].body, /currency%5D=bdt/)
        assert.match(requests[0].body, /client_reference_id=local-payment-1/)
        assert.match(requests[0].body, /managed_payments%5Benabled%5D=false/)
        assert.match(requests[0].body, /CHECKOUT_SESSION_ID/)
    })

    it('reads a paid session only after the webhook signature matches', () => {
        const client = new StripeClient('sk_test', secret)
        const body = Buffer.from(
            JSON.stringify({
                type: 'checkout.session.completed',
                data: { object: { id: 'cs_test_1', object: 'checkout.session' } },
            }),
        )
        const header = `t=${timestamp},v1=${sign(body)}`
        assert.deepEqual(
            client.parseWebhook(body, header),
            { type: 'checkout.session.completed', sessionId: 'cs_test_1' },
        )
        assert.throws(() => client.parseWebhook(body, `t=${timestamp},v1=nope`), {
            name: 'StripeProviderError',
        })
    })
})
