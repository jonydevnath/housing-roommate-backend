import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
    AdminAuditAction,
    ListingStatus,
    UserStatus,
} from '../../../generated/prisma/enums'
import {
    getListingModerationAction,
    getUserReviewAction,
    getUserStatusAction,
} from './admin.rules'

describe('admin status transitions', () => {
    it('allows approval and rejection only from pending review', () => {
        assert.equal(
            getUserReviewAction(UserStatus.PENDING_REVIEW, UserStatus.ACTIVE),
            AdminAuditAction.APPROVE,
        )
        assert.equal(
            getUserReviewAction(UserStatus.PENDING_REVIEW, UserStatus.REJECTED),
            AdminAuditAction.REJECT,
        )
        assert.equal(
            getUserReviewAction(UserStatus.ACTIVE, UserStatus.REJECTED),
            null,
        )
    })

    it('suspends active users and reactivates suspended users only', () => {
        assert.equal(
            getUserStatusAction(UserStatus.ACTIVE, UserStatus.SUSPENDED),
            AdminAuditAction.SUSPEND,
        )
        assert.equal(
            getUserStatusAction(UserStatus.SUSPENDED, UserStatus.ACTIVE),
            AdminAuditAction.REACTIVATE,
        )
        assert.equal(
            getUserStatusAction(
                UserStatus.PENDING_REVIEW,
                UserStatus.SUSPENDED,
            ),
            null,
        )
    })

    it('allows listing approval, rejection, suspension and reactivation transitions', () => {
        assert.equal(
            getListingModerationAction(
                ListingStatus.PENDING_REVIEW,
                ListingStatus.ACTIVE,
            ),
            AdminAuditAction.APPROVE,
        )
        assert.equal(
            getListingModerationAction(
                ListingStatus.PENDING_REVIEW,
                ListingStatus.REJECTED,
            ),
            AdminAuditAction.REJECT,
        )
        assert.equal(
            getListingModerationAction(
                ListingStatus.ACTIVE,
                ListingStatus.SUSPENDED,
            ),
            AdminAuditAction.SUSPEND,
        )
        assert.equal(
            getListingModerationAction(
                ListingStatus.SUSPENDED,
                ListingStatus.ACTIVE,
            ),
            AdminAuditAction.REACTIVATE,
        )
        assert.equal(
            getListingModerationAction(
                ListingStatus.RENTED,
                ListingStatus.SUSPENDED,
            ),
            null,
        )
    })
})
