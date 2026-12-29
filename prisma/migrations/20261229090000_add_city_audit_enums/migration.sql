-- AlterEnum
ALTER TYPE "AdminAuditEntityType" ADD VALUE IF NOT EXISTS 'CITY';

-- AlterEnum
ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'CREATE';

-- AlterEnum
ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'UPDATE';

-- AlterEnum
ALTER TYPE "AdminAuditAction" ADD VALUE IF NOT EXISTS 'DELETE';
