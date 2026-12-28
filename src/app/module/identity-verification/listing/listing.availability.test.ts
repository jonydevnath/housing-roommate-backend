import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
    AVAILABILITY_CONFIRMATION_WINDOW_MS,
    AVAILABILITY_REMINDER_AFTER_MS,
    isAvailabilityFresh,
    isAvailabilityReminderDue,
} from './listing.availability'

describe('listing availability confirmation', () => {
    const now = new Date('2026-12-27T12:00:00.000Z')

    it('treats confirmations as fresh for 72 hours only', () => {
        assert.equal(
            isAvailabilityFresh(
                new Date(
                    now.getTime() - AVAILABILITY_CONFIRMATION_WINDOW_MS + 1,
                ),
                now,
            ),
            true,
        )
        assert.equal(
            isAvailabilityFresh(
                new Date(now.getTime() - AVAILABILITY_CONFIRMATION_WINDOW_MS),
                now,
            ),
            false,
        )
        assert.equal(isAvailabilityFresh(null, now), false)
    })

    it('sends one reminder after 48 hours if not already sent', () => {
        const reminderDueAt = new Date(
            now.getTime() - AVAILABILITY_REMINDER_AFTER_MS,
        )
        assert.equal(isAvailabilityReminderDue(reminderDueAt, null, now), true)
        assert.equal(
            isAvailabilityReminderDue(
                new Date(reminderDueAt.getTime() + 1),
                null,
                now,
            ),
            false,
        )
        assert.equal(isAvailabilityReminderDue(reminderDueAt, now, now), false)
    })
})
