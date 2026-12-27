import type { NextFunction, Request, Response } from 'express'
import type { JwtPayload } from 'jsonwebtoken'
import type { Role } from '../../generated/prisma/enums'
import config from '../config'
import { prisma } from '../lib/prisma'
import { getPrimaryRole } from '../module/auth/auth.roles'
import { catchAsync } from '../utils/catchAsync'
import { HttpError } from '../utils/httpError'
import { jwtUtils } from '../utils/jwt'

declare global {
    namespace Express {
        interface Request {
            user?: {
                email: string
                name: string
                userId: string
                role: Role
                roles: Role[]
            }
        }
    }
}

// auth(Role.ADMIN, Role.USER, Role.Author)
// auth() => ...requiredRoles => [Role.ADMIN, Role.USER, Role.AUTHOR]
export const auth = (...requiredRoles: Role[]) => {
    return catchAsync(
        async (req: Request, res: Response, next: NextFunction) => {
            const token = req.cookies.accessToken
                ? req.cookies.accessToken
                : req.headers.authorization?.startsWith('Bearer ')
                  ? req.headers.authorization?.split(' ')[1]
                  : req.headers.authorization

            if (!token) {
                throw new HttpError(
                    401,
                    'You are not logged in. Please log in to access this resource.',
                )
            }

            const verifiedToken = jwtUtils.verifyToken(
                token,
                config.jwt_access_secret,
            )

            if (
                !verifiedToken.success ||
                !verifiedToken.data ||
                typeof verifiedToken.data === 'string'
            ) {
                throw new HttpError(401, 'Invalid access token.')
            }

            const { userId } = verifiedToken.data as JwtPayload
            if (typeof userId !== 'string') {
                throw new HttpError(401, 'Invalid access token.')
            }

            const user = await prisma.user.findUnique({
                where: { id: userId },
                select: {
                    id: true,
                    email: true,
                    name: true,
                    roles: true,
                    status: true,
                },
            })

            if (!user) {
                throw new HttpError(401, 'User not found. Please log in again.')
            }

            if (user.status === 'BLOCKED' || user.status === 'DELETED') {
                throw new HttpError(
                    403,
                    'Your account cannot access this resource.',
                )
            }

            if (
                user.roles.length === 0 ||
                (requiredRoles.length &&
                    !user.roles.some((role) => requiredRoles.includes(role)))
            ) {
                throw new HttpError(
                    403,
                    "Forbidden. You don't have permission to access this resource.",
                )
            }

            req.user = {
                email: user.email,
                name: user.name,
                userId: user.id,
                role: getPrimaryRole(user.roles),
                roles: user.roles,
            }

            next()
        },
    )
}
