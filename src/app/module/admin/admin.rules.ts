import type {
    AdminAuditAction,
    ListingStatus,
    UserStatus,
} from '../../../generated/prisma/enums'
import {
    AdminAuditAction as AdminAuditActionValue,
    ListingStatus as ListingStatusValue,
    UserStatus as UserStatusValue,
} from '../../../generated/prisma/enums'

export const getUserReviewAction = (
    current: UserStatus,
    next: UserStatus,
): AdminAuditAction | null => {
    if (current !== UserStatusValue.PENDING_REVIEW) {
        return null
    }
    if (next === UserStatusValue.ACTIVE) {
        return AdminAuditActionValue.APPROVE
    }
    if (next === UserStatusValue.REJECTED) {
        return AdminAuditActionValue.REJECT
    }
    return null
}

export const getUserStatusAction = (
    current: UserStatus,
    next: UserStatus,
): AdminAuditAction | null => {
    if (
        current === UserStatusValue.ACTIVE &&
        next === UserStatusValue.SUSPENDED
    ) {
        return AdminAuditActionValue.SUSPEND
    }
    if (
        current === UserStatusValue.SUSPENDED &&
        next === UserStatusValue.ACTIVE
    ) {
        return AdminAuditActionValue.REACTIVATE
    }
    return null
}

export const getListingModerationAction = (
    current: ListingStatus,
    next: ListingStatus,
): AdminAuditAction | null => {
    if (current === next || current === ListingStatusValue.RENTED) {
        return null
    }
    if (
        current === ListingStatusValue.PENDING_REVIEW &&
        next === ListingStatusValue.ACTIVE
    ) {
        return AdminAuditActionValue.APPROVE
    }
    if (
        current === ListingStatusValue.SUSPENDED &&
        next === ListingStatusValue.ACTIVE
    ) {
        return AdminAuditActionValue.REACTIVATE
    }
    if (
        current === ListingStatusValue.PENDING_REVIEW &&
        next === ListingStatusValue.REJECTED
    ) {
        return AdminAuditActionValue.REJECT
    }
    if (
        (current === ListingStatusValue.PENDING_REVIEW ||
            current === ListingStatusValue.ACTIVE) &&
        next === ListingStatusValue.SUSPENDED
    ) {
        return AdminAuditActionValue.SUSPEND
    }
    return null
}
