import type { Role } from '../../../generated/prisma/browser'
import type { AccountType } from './auth.roles'

export interface ILoginUserPayload {
    email: string
    password: string
}

export interface IRegisterUserPayload {
    name: string
    email: string
    password: string
    phone?: string
    whatsappPhone?: string
    accountType?: AccountType
}

export interface IRequestUser {
    userId: string
    email: string
    name: string
    role: Role
    roles: Role[]
}

export interface IGoogleTokenPayload {
    idToken: string
    accountType?: AccountType
}
