import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
    AdminAuditAction,
    AdminAuditEntityType,
    Role,
    UserStatus,
} from '../../../generated/prisma/enums'
import {
    adminAuditQuerySchema,
    adminUserQuerySchema,
    citiesQuerySchema,
    createCitySchema,
    reviewUserSchema,
    updateCitySchema,
    updatePaymentSettingsSchema,
    updateUserStatusSchema,
} from './admin.validation'

describe('admin request validation', () => {
    it('defaults user management to a paginated all-users list', () => {
        assert.deepEqual(adminUserQuerySchema.parse({}), {
            page: 1,
            limit: 10,
        })
        assert.deepEqual(
            adminUserQuerySchema.parse({
                status: UserStatus.PENDING_REVIEW,
                role: Role.LANDLORD,
                q: 'river',
            }),
            {
                page: 1,
                limit: 10,
                status: UserStatus.PENDING_REVIEW,
                role: Role.LANDLORD,
                q: 'river',
            },
        )
    })

    it('restricts review and status updates to supported transitions', () => {
        assert.equal(
            reviewUserSchema.safeParse({ status: UserStatus.ACTIVE }).success,
            true,
        )
        assert.equal(
            reviewUserSchema.safeParse({ status: UserStatus.SUSPENDED })
                .success,
            false,
        )
        assert.equal(
            updateUserStatusSchema.safeParse({
                status: UserStatus.SUSPENDED,
            }).success,
            true,
        )
        assert.equal(
            updateUserStatusSchema.safeParse({ status: UserStatus.REJECTED })
                .success,
            false,
        )
    })

    it('accepts partial payment setting updates and rejects bad amounts', () => {
        assert.equal(
            updatePaymentSettingsSchema.safeParse({ contactAccessFee: '150.50' })
                .success,
            true,
        )
        assert.equal(
            updatePaymentSettingsSchema.safeParse({ bookingDeposit: '2500' })
                .success,
            true,
        )
        assert.equal(updatePaymentSettingsSchema.safeParse({}).success, false)
        assert.equal(
            updatePaymentSettingsSchema.safeParse({ contactAccessFee: '-1' })
                .success,
            false,
        )
        assert.equal(
            updatePaymentSettingsSchema.safeParse({ contactAccessFee: '50.00' })
                .success,
            false,
        )
        assert.equal(
            updatePaymentSettingsSchema.safeParse({ bookingDeposit: '12.345' })
                .success,
            false,
        )
    })

    it('paginates and filters audit events without accepting extra fields', () => {
        assert.deepEqual(
            adminAuditQuerySchema.parse({
                entityType: AdminAuditEntityType.USER,
                action: AdminAuditAction.APPROVE,
            }),
            {
                page: 1,
                limit: 10,
                entityType: AdminAuditEntityType.USER,
                action: AdminAuditAction.APPROVE,
            },
        )
        assert.equal(
            adminAuditQuerySchema.safeParse({ includeSecrets: true }).success,
            false,
        )
    })

    it('accepts city audit events in audit filters', () => {
        assert.deepEqual(
            adminAuditQuerySchema.parse({
                entityType: AdminAuditEntityType.CITY,
                action: AdminAuditAction.CREATE,
            }),
            {
                page: 1,
                limit: 10,
                entityType: AdminAuditEntityType.CITY,
                action: AdminAuditAction.CREATE,
            },
        )
    })

    it('validates city payloads and normalizes country codes', () => {
        assert.deepEqual(citiesQuerySchema.parse({}), {
            page: 1,
            limit: 10,
        })
        assert.deepEqual(
            createCitySchema.parse({
                name: ' Chattogram ',
                region: 'Chattogram Division',
                countryCode: 'bd',
            }),
            {
                name: 'Chattogram',
                region: 'Chattogram Division',
                countryCode: 'BD',
            },
        )
        assert.deepEqual(createCitySchema.parse({ name: 'Dhaka' }), {
            name: 'Dhaka',
        })
        assert.equal(createCitySchema.safeParse({ name: '  ' }).success, false)
        assert.equal(
            createCitySchema.safeParse({ name: 'Dhaka', countryCode: 'BGD' })
                .success,
            false,
        )
        assert.equal(updateCitySchema.safeParse({}).success, false)
        assert.equal(updateCitySchema.safeParse({ region: null }).success, true)
    })
})
