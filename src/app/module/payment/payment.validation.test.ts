import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
    createPaymentSchema,
    landlordReactivationReasonSchema,
    outcomeSchema,
    reportContactAccessSchema,
    reviewContactAccessComplaintSchema,
    stripeReturnSchema,
} from './payment.validation'

describe('payment request validation', () => {
    it('accepts only a listing id for fixed-price payment requests', () => {
        assert.equal(
            createPaymentSchema.safeParse({
                listingId: '4c16ac12-59d8-4a33-9133-23e2ef65d27f',
            }).success,
            true,
        )
        assert.equal(
            createPaymentSchema.safeParse({
                listingId: '4c16ac12-59d8-4a33-9133-23e2ef65d27f',
                amount: 1,
            }).success,
            false,
        )
    })

    it('rejects invalid return params and renter outcomes outside the workflow', () => {
        assert.equal(
            stripeReturnSchema.safeParse({
                session_id: 'cs_test_1',
            }).success,
            true,
        )
        assert.equal(
            stripeReturnSchema.safeParse({
                payment_id: '4c16ac12-59d8-4a33-9133-23e2ef65d27f',
                canceled: '1',
            }).success,
            true,
        )
        assert.equal(stripeReturnSchema.safeParse({}).success, false)
        assert.equal(
            outcomeSchema.safeParse({ outcome: 'RENTED' }).success,
            true,
        )
        assert.equal(
            outcomeSchema.safeParse({ outcome: 'CANCELLED' }).success,
            false,
        )
        assert.equal(
            landlordReactivationReasonSchema.safeParse('TENANT_NOT_RESPONDING')
                .success,
            true,
        )
        assert.equal(
            landlordReactivationReasonSchema.safeParse('OTHER').success,
            false,
        )
    })

    it('validates contact complaints and admin refund decisions', () => {
        assert.equal(
            reportContactAccessSchema.safeParse({
                paymentId: '4c16ac12-59d8-4a33-9133-23e2ef65d27f',
                reason: 'HOST_UNRESPONSIVE',
                details: 'No answer for three days.',
            }).success,
            true,
        )
        assert.equal(
            reportContactAccessSchema.safeParse({
                paymentId: '4c16ac12-59d8-4a33-9133-23e2ef65d27f',
                reason: 'REFUND_ME',
            }).success,
            false,
        )
        assert.equal(
            reviewContactAccessComplaintSchema.safeParse({
                decision: 'APPROVE_REFUND',
            }).success,
            true,
        )
        assert.equal(
            reviewContactAccessComplaintSchema.safeParse({
                decision: 'REFUND_NOW',
            }).success,
            false,
        )
    })
})
