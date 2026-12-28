export const AVAILABILITY_CONFIRMATION_WINDOW_MS = 72 * 60 * 60 * 1000
export const AVAILABILITY_REMINDER_AFTER_MS = 48 * 60 * 60 * 1000
export const AVAILABILITY_REMINDER_CLAIM_MS = 15 * 60 * 1000

export const isAvailabilityFresh = (confirmedAt: Date | null, now: Date) =>
    confirmedAt !== null &&
    confirmedAt.getTime() > now.getTime() - AVAILABILITY_CONFIRMATION_WINDOW_MS

export const isAvailabilityReminderDue = (
    confirmedAt: Date | null,
    reminderSentAt: Date | null,
    now: Date,
) =>
    confirmedAt !== null &&
    reminderSentAt === null &&
    confirmedAt.getTime() <= now.getTime() - AVAILABILITY_REMINDER_AFTER_MS
