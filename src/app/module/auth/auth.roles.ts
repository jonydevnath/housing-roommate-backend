import { Role, UserStatus } from '../../../generated/prisma/enums'

export type AccountType = Exclude<Role, 'ADMIN'>

export const initialRolesForAccountType = (accountType: AccountType): Role[] =>
    accountType === Role.LANDLORD ? [Role.LANDLORD, Role.TENANT] : [Role.TENANT]

export const addRole = (roles: Role[], role: Role): Role[] =>
    roles.includes(role) ? roles : [...roles, role]

export const canBecomeLandlord = (
    status: UserStatus,
    identityVerified: boolean,
) => status === UserStatus.ACTIVE && identityVerified

export const canAccessAccount = (status: UserStatus) =>
    status !== UserStatus.SUSPENDED &&
    status !== UserStatus.BLOCKED &&
    status !== UserStatus.DELETED

export const getPrimaryRole = (roles: Role[]): Role => {
    const [role] = roles
    if (!role) {
        throw new Error('User has no assigned roles')
    }
    return role
}
