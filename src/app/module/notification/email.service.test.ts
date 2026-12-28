import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

process.env.RESEND_API_KEY = 'test-api-key'
process.env.RESEND_FROM_EMAIL = 'Housing Platform <notices@example.com>'
const { sendTransactionalEmail } = await import('./email.service')

describe('Resend transactional email', () => {
    it('sends the configured sender and message to Resend', async () => {
        const originalFetch = globalThis.fetch
        let request: RequestInit | undefined
        globalThis.fetch = async (_input, init) => {
            request = init
            return new Response(null, { status: 200 })
        }
        try {
            await sendTransactionalEmail({
                to: 'landlord@example.com',
                subject: 'Confirm your listing',
                text: 'Please confirm availability.',
            })
        } finally {
            globalThis.fetch = originalFetch
        }

        assert.equal(request?.method, 'POST')
        assert.equal(
            new Headers(request?.headers).get('Authorization'),
            'Bearer test-api-key',
        )
        assert.deepEqual(JSON.parse(String(request?.body)), {
            from: 'Housing Platform <notices@example.com>',
            to: ['landlord@example.com'],
            subject: 'Confirm your listing',
            text: 'Please confirm availability.',
        })
    })

    it('surfaces provider failures', async () => {
        const originalFetch = globalThis.fetch
        globalThis.fetch = async () =>
            new Response('sender is not verified', { status: 422 })
        try {
            await assert.rejects(
                sendTransactionalEmail({
                    to: 'landlord@example.com',
                    subject: 'Confirm your listing',
                    text: 'Please confirm availability.',
                }),
                /status 422: sender is not verified/,
            )
        } finally {
            globalThis.fetch = originalFetch
        }
    })
})
