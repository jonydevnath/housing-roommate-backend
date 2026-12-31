import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
    BookingOutcome,
    BookingStatus,
    ListingStatus,
} from '../../../generated/prisma/enums'
import type { StripeCheckoutSession } from './stripe.client'
import {
    getPostRefundState,
    isCompletedPaymentFor,
    sumSucceededRefundMinor,
} from './payment.rules'

describe('payment confirmation rules', () => {
    const expected = {
        providerPaymentId: 'cs_test_1',
        paymentId: 'local-payment-1',
        amount: '2000.00',
    }
    const completed: StripeCheckoutSession = {
        id: 'cs_test_1',
        url: 'https://checkout.stripe.com/c/pay/cs_test_1',
        status: 'complete',
        paymentStatus: 'paid',
        localPaymentId: 'local-payment-1',
        currency: 'bdt',
        amountMinor: 200000,
        paymentIntentId: 'pi_1',
        refundableAmountMinor: 200000,
    }

    it('confirms a checkout only when session, invoice, currency, and amount match', () => {
        assert.equal(isCompletedPaymentFor(completed, expected), true)
        assert.equal(
            isCompletedPaymentFor(
                { ...completed, amountMinor: 3000 },
                expected,
            ),
            false,
        )
        assert.equal(
            isCompletedPaymentFor(
                { ...completed, localPaymentId: 'other-payment' },
                expected,
            ),
            false,
        )
    })

    it('adds only succeeded refund amounts', () => {
        assert.equal(
            sumSucceededRefundMinor([
                { amountMinor: 100000, status: 'succeeded' },
                { amountMinor: 100000, status: 'pending' },
                { amountMinor: 50000, status: 'succeeded' },
            ]),
            150000,
        )
        assert.equal(
            sumSucceededRefundMinor([
                { amountMinor: 10.5, status: 'succeeded' },
            ]),
            null,
        )
    })

    it('reopens a not-rented listing only if it has not expired', () => {
        const now = new Date('2026-01-10T00:00:00.000Z')
        assert.deepEqual(
            getPostRefundState(
                BookingOutcome.NOT_RENTED,
                new Date('2026-01-11T00:00:00.000Z'),
                now,
            ),
            {
                bookingStatus: BookingStatus.CANCELLED,
                listingStatus: ListingStatus.ACTIVE,
            },
        )
        assert.deepEqual(
            getPostRefundState(
                BookingOutcome.NOT_RENTED,
                new Date('2026-01-10T00:00:00.000Z'),
                now,
            ),
            {
                bookingStatus: BookingStatus.CANCELLED,
                listingStatus: ListingStatus.EXPIRED,
            },
        )
        assert.deepEqual(
            getPostRefundState(
                BookingOutcome.RENTED,
                new Date('2026-01-11T00:00:00.000Z'),
                now,
            ),
            {
                bookingStatus: BookingStatus.COMPLETED,
                listingStatus: null,
            },
        )
    })
})
