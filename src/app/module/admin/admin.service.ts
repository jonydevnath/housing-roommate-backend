import httpStatus from 'http-status'
import type { z } from 'zod'
import { Prisma } from '../../../generated/prisma/client'
import {
    AdminAuditAction,
    AdminAuditEntityType,
    Role,
} from '../../../generated/prisma/enums'
import { prisma } from '../../lib/prisma'
import { HttpError } from '../../utils/httpError'
import { recordAdminAuditEvent } from './admin.audit'
import { getUserReviewAction, getUserStatusAction } from './admin.rules'
import type {
    adminAuditQuerySchema,
    adminUserQuerySchema,
    citiesQuerySchema,
    createCitySchema,
    reviewUserSchema,
    updateCitySchema,
    updateUserStatusSchema,
} from './admin.validation'

type AdminUserQuery = z.infer<typeof adminUserQuerySchema>
type ReviewUserInput = z.infer<typeof reviewUserSchema>
type UpdateUserStatusInput = z.infer<typeof updateUserStatusSchema>
type AdminAuditQuery = z.infer<typeof adminAuditQuerySchema>
type CitiesQuery = z.infer<typeof citiesQuerySchema>
type CreateCityInput = z.infer<typeof createCitySchema>
type UpdateCityInput = z.infer<typeof updateCitySchema>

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

const citySelect = {
    id: true,
    name: true,
    region: true,
    countryCode: true,
    slug: true,
    createdAt: true,
} as const

const slugifyCityName = (name: string) =>
    name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')

const citySlugOrThrow = (name: string) => {
    const slug = slugifyCityName(name)
    if (!slug) {
        throw new HttpError(
            httpStatus.BAD_REQUEST,
            'City name must contain at least one letter or number',
        )
    }
    return slug
}

const getCities = async (query: CitiesQuery) => {
    const where: Prisma.CityWhereInput = query.q
        ? {
              OR: [
                  { name: { contains: query.q, mode: 'insensitive' } },
                  { region: { contains: query.q, mode: 'insensitive' } },
                  { slug: { contains: query.q, mode: 'insensitive' } },
              ],
          }
        : {}
    const skip = (query.page - 1) * query.limit
    const [data, total] = await prisma.$transaction([
        prisma.city.findMany({
            where,
            select: citySelect,
            orderBy: { name: 'asc' },
            skip,
            take: query.limit,
        }),
        prisma.city.count({ where }),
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

const getCity = async (id: string) => {
    const city = await prisma.city.findUnique({
        where: { id },
        select: citySelect,
    })
    if (!city) {
        throw new HttpError(httpStatus.NOT_FOUND, 'City not found')
    }
    return city
}

const createCity = async (adminId: string, input: CreateCityInput) => {
    try {
        return await prisma.$transaction(async (transaction) => {
            const city = await transaction.city.create({
                data: {
                    name: input.name,
                    region: input.region ?? null,
                    countryCode: input.countryCode,
                    slug: citySlugOrThrow(input.name),
                },
                select: citySelect,
            })
            await recordAdminAuditEvent(transaction, {
                adminId,
                entityType: AdminAuditEntityType.CITY,
                entityId: city.id,
                action: AdminAuditAction.CREATE,
                toStatus: city.name,
            })
            return city
        })
    } catch (error) {
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
        ) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'A city with this name already exists',
            )
        }
        throw error
    }
}

const updateCity = async (
    adminId: string,
    id: string,
    input: UpdateCityInput,
) => {
    try {
        return await prisma.$transaction(async (transaction) => {
            const city = await transaction.city.findUnique({
                where: { id },
                select: { id: true, name: true },
            })
            if (!city) {
                throw new HttpError(httpStatus.NOT_FOUND, 'City not found')
            }
            const updated = await transaction.city.update({
                where: { id },
                data: {
                    ...input,
                    ...(input.name !== undefined
                        ? { slug: citySlugOrThrow(input.name) }
                        : {}),
                },
                select: citySelect,
            })
            await recordAdminAuditEvent(transaction, {
                adminId,
                entityType: AdminAuditEntityType.CITY,
                entityId: id,
                action: AdminAuditAction.UPDATE,
                fromStatus: city.name,
                toStatus: updated.name,
            })
            return updated
        })
    } catch (error) {
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
        ) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'A city with this name already exists',
            )
        }
        throw error
    }
}

const deleteCity = async (adminId: string, id: string) => {
    try {
        return await prisma.$transaction(async (transaction) => {
            const city = await transaction.city.findUnique({
                where: { id },
                select: { id: true, name: true },
            })
            if (!city) {
                throw new HttpError(httpStatus.NOT_FOUND, 'City not found')
            }
            await transaction.city.delete({ where: { id } })
            await recordAdminAuditEvent(transaction, {
                adminId,
                entityType: AdminAuditEntityType.CITY,
                entityId: id,
                action: AdminAuditAction.DELETE,
                fromStatus: city.name,
                toStatus: 'DELETED',
            })
            return { id }
        })
    } catch (error) {
        if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2003'
        ) {
            throw new HttpError(
                httpStatus.CONFLICT,
                'City cannot be deleted because listings reference it',
            )
        }
        throw error
    }
}

export const AdminService = {
    getUsers,
    reviewUser,
    updateUserStatus,
    getAuditLogs,
    getCities,
    getCity,
    createCity,
    updateCity,
    deleteCity,
}
