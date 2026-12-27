import httpStatus from 'http-status'
import type { z } from 'zod'
import type { Prisma } from '../../../generated/prisma/client'
import { AdminAuditEntityType, Role } from '../../../generated/prisma/enums'
import { prisma } from '../../lib/prisma'
import { HttpError } from '../../utils/httpError'
import { recordAdminAuditEvent } from './admin.audit'
import { getUserReviewAction, getUserStatusAction } from './admin.rules'
import type {
    adminAuditQuerySchema,
    adminUserQuerySchema,
    reviewUserSchema,
    updateUserStatusSchema,
} from './admin.validation'

type AdminUserQuery = z.infer<typeof adminUserQuerySchema>
type ReviewUserInput = z.infer<typeof reviewUserSchema>
type UpdateUserStatusInput = z.infer<typeof updateUserStatusSchema>
type AdminAuditQuery = z.infer<typeof adminAuditQuerySchema>

const adminUserSelect = {
    id: true,
    name: true,
    email: true,
    phone: true,
    whatsappPhone: true,
    avatarUrl: true,
    roles: true,
    status: true,
    createdAt: true,
    reviewedAt: true,
    reviewNote: true,
    city: {
        select: { id: true, name: true, region: true },
    },
    identityVerifications: {
        select: { status: true, verifiedAt: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
    },
} as const

const getUsers = async (query: AdminUserQuery) => {
    const where: Prisma.UserWhereInput = {
        ...(query.status ? { status: query.status } : {}),
        ...(query.role ? { roles: { has: query.role } } : {}),
        ...(query.q
            ? {
                  OR: [
                      { name: { contains: query.q, mode: 'insensitive' } },
                      { email: { contains: query.q, mode: 'insensitive' } },
                  ],
              }
            : {}),
    }
    const skip = (query.page - 1) * query.limit
    const [data, total] = await prisma.$transaction([
        prisma.user.findMany({
            where,
            select: adminUserSelect,
            orderBy: { createdAt: 'desc' },
            skip,
            take: query.limit,
        }),
        prisma.user.count({ where }),
    ])

    return {
        data,
        meta: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit),
        },
    }
}

const assertModeratableUser = (
    user: { roles: Role[] },
    adminId: string,
    id: string,
) => {
    if (user.roles.includes(Role.ADMIN)) {
        throw new HttpError(
            httpStatus.FORBIDDEN,
            'Admin accounts cannot be moderated through this endpoint',
        )
    }
    if (adminId === id) {
        throw new HttpError(
            httpStatus.FORBIDDEN,
            'You cannot change your own account status',
        )
    }
}

const reviewUser = async (
    adminId: string,
    id: string,
    input: ReviewUserInput,
) =>
    prisma.$transaction(async (transaction) => {
        const user = await transaction.user.findUnique({
            where: { id },
            select: { id: true, status: true, roles: true },
        })
        if (!user) {
            throw new HttpError(httpStatus.NOT_FOUND, 'User not found')
        }
        assertModeratableUser(user, adminId, id)

        const action = getUserReviewAction(user.status, input.status)
        if (!action) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'Only pending users can be approved or rejected',
            )
        }

        const now = new Date()
        const updated = await transaction.user.updateMany({
            where: { id, status: user.status },
            data: {
                status: input.status,
                reviewedById: adminId,
                reviewedAt: now,
                reviewNote: input.note ?? null,
            },
        })
        if (updated.count !== 1) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The user status changed before this review was saved',
            )
        }

        const result = await transaction.user.findUniqueOrThrow({
            where: { id },
            select: adminUserSelect,
        })
        await recordAdminAuditEvent(transaction, {
            adminId,
            entityType: AdminAuditEntityType.USER,
            entityId: id,
            action,
            fromStatus: user.status,
            toStatus: input.status,
            note: input.note,
        })
        return result
    })

const updateUserStatus = async (
    adminId: string,
    id: string,
    input: UpdateUserStatusInput,
) =>
    prisma.$transaction(async (transaction) => {
        const user = await transaction.user.findUnique({
            where: { id },
            select: { id: true, status: true, roles: true },
        })
        if (!user) {
            throw new HttpError(httpStatus.NOT_FOUND, 'User not found')
        }
        assertModeratableUser(user, adminId, id)

        const action = getUserStatusAction(user.status, input.status)
        if (!action) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'Only active users can be suspended and suspended users can be reactivated',
            )
        }

        const updated = await transaction.user.updateMany({
            where: { id, status: user.status },
            data: {
                status: input.status,
                reviewedById: adminId,
                reviewedAt: new Date(),
                reviewNote: input.note ?? null,
            },
        })
        if (updated.count !== 1) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'The user status changed before this update was saved',
            )
        }

        const result = await transaction.user.findUniqueOrThrow({
            where: { id },
            select: adminUserSelect,
        })
        await recordAdminAuditEvent(transaction, {
            adminId,
            entityType: AdminAuditEntityType.USER,
            entityId: id,
            action,
            fromStatus: user.status,
            toStatus: input.status,
            note: input.note,
        })
        return result
    })

const getAuditLogs = async (query: AdminAuditQuery) => {
    const where: Prisma.AdminAuditLogWhereInput = {
        ...(query.entityType ? { entityType: query.entityType } : {}),
        ...(query.entityId ? { entityId: query.entityId } : {}),
        ...(query.action ? { action: query.action } : {}),
    }
    const skip = (query.page - 1) * query.limit
    const [data, total] = await prisma.$transaction([
        prisma.adminAuditLog.findMany({
            where,
            select: {
                id: true,
                adminId: true,
                entityType: true,
                entityId: true,
                action: true,
                fromStatus: true,
                toStatus: true,
                note: true,
                createdAt: true,
                admin: { select: { id: true, name: true, email: true } },
            },
            orderBy: { createdAt: 'desc' },
            skip,
            take: query.limit,
        }),
        prisma.adminAuditLog.count({ where }),
    ])

    return {
        data,
        meta: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit),
        },
    }
}

export const AdminService = {
    getUsers,
    reviewUser,
    updateUserStatus,
    getAuditLogs,
}
