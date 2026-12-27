import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Role } from '../../../generated/prisma/enums'
import { googleLoginSchema, registerUserSchema } from './auth.validation'

describe('auth request validation', () => {
    it('defaults signup to tenant and accepts landlord signup', () => {
        const credentials = {
            name: 'Test User',
            email: 'test@example.com',
            password: 'password',
        }
        assert.equal(
            registerUserSchema.parse(credentials).accountType,
            Role.TENANT,
        )
        assert.equal(
            registerUserSchema.parse({
                ...credentials,
                accountType: Role.LANDLORD,
            }).accountType,
            Role.LANDLORD,
        )
    })

    it('prevents users from self-assigning the admin role', () => {
        const credentials = {
            name: 'Test User',
            email: 'test@example.com',
            password: 'password',
        }
        assert.equal(
            registerUserSchema.safeParse({
                ...credentials,
                accountType: Role.ADMIN,
            }).success,
            false,
        )
        assert.equal(
            googleLoginSchema.safeParse({
                idToken: 'token',
                accountType: Role.ADMIN,
            }).success,
            false,
        )
    })
})
