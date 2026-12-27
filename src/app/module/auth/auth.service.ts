import bcrypt from 'bcrypt'
import httpStatus from 'http-status'
import type { TokenPayload } from 'google-auth-library'
import type { JwtPayload, SignOptions } from 'jsonwebtoken'
import {
    AuthProvider,
    IdentityVerificationStatus,
    Role,
    UserStatus,
} from '../../../generated/prisma/enums'
import config from '../../config'
import { googleClient } from '../../lib/googleAuth'
import { prisma } from '../../lib/prisma'
import { HttpError } from '../../utils/httpError'
import { jwtUtils } from '../../utils/jwt'
import type {
    IGoogleTokenPayload,
    ILoginUserPayload,
    IRegisterUserPayload,
    IRequestUser,
} from './auth.interface'
import {
    addRole,
    canBecomeLandlord,
    getPrimaryRole,
    initialRolesForAccountType,
} from './auth.roles'

const publicUserSelect = {
    id: true,
    name: true,
    email: true,
    avatarUrl: true,
    phone: true,
    whatsappPhone: true,
    roles: true,
    status: true,
    cityId: true,
    emailVerifiedAt: true,
    createdAt: true,
    updatedAt: true,
} as const

type TokenUser = {
    id: string
    name: string
    email: string
    roles: Role[]
}

const presentUser = <T extends { roles: Role[] }>(user: T) => ({
    ...user,
    role: getPrimaryRole(user.roles),
})

const createTokens = (user: TokenUser) => {
    const payload: JwtPayload = {
        userId: user.id,
        name: user.name,
        email: user.email,
        role: getPrimaryRole(user.roles),
        roles: user.roles,
    }

    return {
        accessToken: jwtUtils.createToken(
            payload,
            config.jwt_access_secret,
            config.jwt_access_expires_in as SignOptions,
        ),
        refreshToken: jwtUtils.createToken(
            payload,
            config.jwt_refresh_secret,
            config.jwt_refresh_expires_in as SignOptions,
        ),
    }
}

const registerUser = async (payload: IRegisterUserPayload) => {
    const { name, password } = payload
    const email = payload.email.trim().toLowerCase()

    if (await prisma.user.findUnique({ where: { email } })) {
        throw new Error('User with this email already exists')
    }

    const user = await prisma.user.create({
        data: {
            name,
            email,
            passwordHash: await bcrypt.hash(password, 8),
            phone: payload.phone ?? '',
            whatsappPhone: payload.whatsappPhone ?? '',
            roles: initialRolesForAccountType(
                payload.accountType ?? Role.TENANT,
            ),
            status: UserStatus.PENDING_REVIEW,
            authProvider: AuthProvider.CREDENTIAL,
        },
        select: publicUserSelect,
    })

    const tokens = createTokens(user)

    return { user: presentUser(user), ...tokens }
}

const loginUser = async (payload: ILoginUserPayload) => {
    const email = payload.email.trim().toLowerCase()
    const user = await prisma.user.findUnique({ where: { email } })

    if (!user) {
        throw new Error('User not found')
    }

    if (
        user.status === UserStatus.BLOCKED ||
        user.status === UserStatus.DELETED
    ) {
        throw new Error('User is inactive or not found')
    }

    if (
        !user.passwordHash ||
        !(await bcrypt.compare(payload.password, user.passwordHash))
    ) {
        throw new Error('Invalid credentials')
    }

    return createTokens(user)
}

const getMe = async (requestUser: IRequestUser) => {
    const user = await prisma.user.findUnique({
        where: { id: requestUser.userId },
        select: publicUserSelect,
    })

    if (!user) {
        throw new Error('User not found')
    }

    return presentUser(user)
}

const refreshToken = async (token: string) => {
    const verified = jwtUtils.verifyToken(token, config.jwt_refresh_secret)

    if (
        !verified.success ||
        !verified.data ||
        typeof verified.data === 'string'
    ) {
        throw new Error(
            config.node_env === 'development'
                ? verified.error
                : 'Invalid refresh token',
        )
    }

    const payload = verified.data as JwtPayload
    if (typeof payload.userId !== 'string') {
        throw new Error('Invalid refresh token')
    }

    const user = await prisma.user.findUnique({ where: { id: payload.userId } })

    if (
        !user ||
        user.status === UserStatus.BLOCKED ||
        user.status === UserStatus.DELETED
    ) {
        throw new Error('User is inactive or not found')
    }

    return createTokens(user)
}

const googleLogin = async (payload: IGoogleTokenPayload) => {
    let googlePayload: TokenPayload | undefined
    try {
        const ticket = await googleClient.verifyIdToken({
            idToken: payload.idToken,
            audience: config.google_client_id,
        })
        googlePayload = ticket.getPayload()
    } catch {
        throw new Error('Failed to verify Google token')
    }

    if (
        !googlePayload?.email ||
        !googlePayload.name ||
        googlePayload.email_verified !== true
    ) {
        throw new Error('Google token must contain a verified email and name')
    }

    const email = googlePayload.email.trim().toLowerCase()
    let user = await prisma.user.findUnique({
        where: { googleId: googlePayload.sub },
    })

    if (!user) {
        const existingUser = await prisma.user.findUnique({ where: { email } })

        if (
            existingUser?.googleId &&
            existingUser.googleId !== googlePayload.sub
        ) {
            throw new Error(
                'This account is linked to a different Google account',
            )
        }

        user = existingUser
            ? await prisma.user.update({
                  where: { id: existingUser.id },
                  data: {
                      googleId: googlePayload.sub,
                      authProvider: AuthProvider.GOOGLE,
                      emailVerifiedAt:
                          existingUser.emailVerifiedAt ?? new Date(),
                      avatarUrl: googlePayload.picture ?? undefined,
                  },
              })
            : await prisma.user.create({
                  data: {
                      name: googlePayload.name,
                      email,
                      phone: '',
                      whatsappPhone: '',
                      googleId: googlePayload.sub,
                      authProvider: AuthProvider.GOOGLE,
                      emailVerifiedAt: new Date(),
                      avatarUrl: googlePayload.picture,
                      roles: initialRolesForAccountType(
                          payload.accountType ?? Role.TENANT,
                      ),
                  },
              })
    }

    if (
        user.status === UserStatus.BLOCKED ||
        user.status === UserStatus.DELETED
    ) {
        throw new Error('User is inactive or not found')
    }

    const tokens = createTokens(user)

    return tokens
}

const becomeLandlord = async (userId: string) =>
    prisma.$transaction(async (transaction) => {
        const user = await transaction.user.findUnique({
            where: { id: userId },
            select: {
                ...publicUserSelect,
                identityVerifications: {
                    where: { status: IdentityVerificationStatus.VERIFIED },
                    select: { id: true },
                    take: 1,
                },
            },
        })

        if (!user) {
            throw new HttpError(httpStatus.NOT_FOUND, 'User not found')
        }
        if (
            !canBecomeLandlord(
                user.status,
                user.identityVerifications.length > 0,
            )
        ) {
            throw new HttpError(
                httpStatus.FORBIDDEN,
                'An active, identity-verified account is required for landlord access',
            )
        }

        const { identityVerifications, ...userDetails } = user
        const updatedUser = user.roles.includes(Role.LANDLORD)
            ? userDetails
            : await transaction.user.update({
                  where: { id: userId },
                  data: { roles: addRole(user.roles, Role.LANDLORD) },
                  select: publicUserSelect,
              })

        return {
            user: presentUser(updatedUser),
            ...createTokens(updatedUser),
        }
    })

export const AuthService = {
    registerUser,
    loginUser,
    getMe,
    refreshToken,
    googleLogin,
    becomeLandlord,
}
