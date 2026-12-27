import type { Prisma } from '../../../generated/prisma/client'
import type {
    AdminAuditAction,
    AdminAuditEntityType,
} from '../../../generated/prisma/enums'

type AdminAuditEvent = {
    adminId: string
    entityType: AdminAuditEntityType
    entityId: string
    action: AdminAuditAction
    fromStatus?: string
    toStatus: string
    note?: string | null
}

export const recordAdminAuditEvent = (
    transaction: Prisma.TransactionClient,
    event: AdminAuditEvent,
) => transaction.adminAuditLog.create({ data: event })
