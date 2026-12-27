import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { describe, it } from 'node:test'
import { diditSignature } from './identity-verification.service'

describe('Didit webhook signature canonicalization', () => {
    it('sorts nested object keys and preserves Unicode when signing', () => {
        const first = {
            status: 'Approved',
            decision: { name: 'Sāra', score: 92 },
        }
        const reordered = {
            decision: { score: 92, name: 'Sāra' },
            status: 'Approved',
        }
        const expected = createHmac('sha256', 'test-secret')
            .update(
                '{"decision":{"name":"Sāra","score":92},"status":"Approved"}',
                'utf8',
            )
            .digest('hex')

        assert.equal(diditSignature(first, 'test-secret'), expected)
        assert.equal(diditSignature(reordered, 'test-secret'), expected)
        assert.notEqual(
            diditSignature({ ...first, status: 'Declined' }, 'test-secret'),
            expected,
        )
        assert.equal(
            diditSignature({ a: 1, A: 2 }, 'test-secret'),
            createHmac('sha256', 'test-secret')
                .update('{"A":2,"a":1}')
                .digest('hex'),
        )
    })
})
