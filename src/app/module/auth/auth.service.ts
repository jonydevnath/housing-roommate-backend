import bcrypt from 'bcrypt'
import type { JwtPayload, SignOptions } from 'jsonwebtoken'
import { AuthProvider, Role, UserStatus } from '../../../generated/prisma/enums'
import config from '../../config'
import { googleClient } from '../../lib/googleAuth'
import { prisma } from '../../lib/prisma'
import { jwtUtils } from '../../utils/jwt'
import {
    IGoogleTokenPayload,
    ILoginUserPayload,
    IRegisterUserPayload,
    IRequestUser,
} from './auth.interface'

const publicUserSelect = {
    id: true,
    name: true,
    email: true,
    avatarUrl: true,
    phone: true,
    whatsappPhone: true,
    role: true,
    status: true,
    cityId: true,
    emailVerifiedAt: true,
    createdAt: true,
    updatedAt: true,
} as const

const createTokens = (payload: JwtPayload) => ({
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
})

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
            role: Role.TENANT,
            status: UserStatus.PENDING_REVIEW,
            authProvider: AuthProvider.CREDENTIAL,
        },
        select: publicUserSelect,
    })

    const tokens = createTokens({
        userId: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
    })

    return { user, ...tokens }
}

const loginUser = async (payload: ILoginUserPayload) => {
    const email = payload.email.trim().toLowerCase()
    const user = await prisma.user.findUnique({ where: { email } })

    if (!user) {
        throw new Error('User not found')
    }

    if (user.status === UserStatus.BLOCKED || user.status === UserStatus.DELETED) {
        throw new Error('User is inactive or not found')
    }

    if (!user.passwordHash || !(await bcrypt.compare(payload.password, user.passwordHash))) {
        throw new Error('Invalid credentials')
    }

    return createTokens({
        userId: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
    })
}

const getMe = async (requestUser: IRequestUser) => {
    const user = await prisma.user.findUnique({
        where: { id: requestUser.userId },
        select: publicUserSelect,
    })

    if (!user) {
        throw new Error('User not found')
    }

    return user
}

const refreshToken = async (token: string) => {
    const verified = jwtUtils.verifyToken(token, config.jwt_refresh_secret)

    if (!verified.success || !verified.data || typeof verified.data === 'string') {
        throw new Error(config.node_env === 'development' ? verified.error : 'Invalid refresh token')
    }

    const payload = verified.data as JwtPayload
    if (typeof payload.userId !== 'string') {
        throw new Error('Invalid refresh token')
    }

    const user = await prisma.user.findUnique({ where: { id: payload.userId } })

    if (!user || user.status === UserStatus.BLOCKED || user.status === UserStatus.DELETED) {
        throw new Error('User is inactive or not found')
    }

    return createTokens({
        userId: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
    })
}

const googleLogin = async (payload: IGoogleTokenPayload) => {
    let googlePayload
    try {
        const ticket = await googleClient.verifyIdToken({
            idToken: payload.idToken,
            audience: config.google_client_id,
        })
        googlePayload = ticket.getPayload()
    } catch {
        throw new Error('Failed to verify Google token')
    }

    if (!googlePayload?.email || !googlePayload.name || googlePayload.email_verified !== true) {
        throw new Error('Google token must contain a verified email and name')
    }

    const email = googlePayload.email.trim().toLowerCase()
    let user = await prisma.user.findUnique({ where: { googleId: googlePayload.sub } })

    if (!user) {
        const existingUser = await prisma.user.findUnique({ where: { email } })

        if (existingUser?.googleId && existingUser.googleId !== googlePayload.sub) {
            throw new Error('This account is linked to a different Google account')
        }

        user = existingUser
            ? await prisma.user.update({
                where: { id: existingUser.id },
                data: {
                    googleId: googlePayload.sub,
                    authProvider: AuthProvider.GOOGLE,
                    emailVerifiedAt: existingUser.emailVerifiedAt ?? new Date(),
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
                    role: Role.TENANT,
                },
            })
    }

    if (user.status === UserStatus.BLOCKED || user.status === UserStatus.DELETED) {
        throw new Error('User is inactive or not found')
    }

    const tokens = createTokens({
        userId: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
    })

    return tokens
}

export const AuthService = {
    registerUser,
    loginUser,
    getMe,
    refreshToken,
    googleLogin,
}
