import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Role, UserStatus } from '../../../generated/prisma/enums'
import {
    addRole,
    canAccessAccount,
    canBecomeLandlord,
    getPrimaryRole,
    initialRolesForAccountType,
} from './auth.roles'

describe('account roles', () => {
    it('gives landlord signups both renter and host capabilities', () => {
        assert.deepEqual(initialRolesForAccountType(Role.LANDLORD), [
            Role.LANDLORD,
            Role.TENANT,
        ])
        assert.deepEqual(initialRolesForAccountType(Role.TENANT), [Role.TENANT])
    })

    it('adds a role idempotently and preserves the primary role', () => {
        const roles = addRole([Role.TENANT], Role.LANDLORD)
        assert.deepEqual(roles, [Role.TENANT, Role.LANDLORD])
        assert.deepEqual(addRole(roles, Role.LANDLORD), roles)
        assert.equal(getPrimaryRole(roles), Role.TENANT)
    })

    it('requires both an active account and verified identity to add landlord access', () => {
        assert.equal(canBecomeLandlord(UserStatus.ACTIVE, true), true)
        assert.equal(canBecomeLandlord(UserStatus.PENDING_REVIEW, true), false)
        assert.equal(canBecomeLandlord(UserStatus.ACTIVE, false), false)
    })

    it('denies suspended, blocked, and deleted accounts while allowing onboarding statuses', () => {
        assert.equal(canAccessAccount(UserStatus.SUSPENDED), false)
        assert.equal(canAccessAccount(UserStatus.BLOCKED), false)
        assert.equal(canAccessAccount(UserStatus.DELETED), false)
        assert.equal(canAccessAccount(UserStatus.PENDING_REVIEW), true)
        assert.equal(canAccessAccount(UserStatus.REJECTED), true)
    })
})
