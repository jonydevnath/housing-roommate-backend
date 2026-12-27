CREATE TYPE "AdminAuditEntityType" AS ENUM ('USER', 'LISTING');

CREATE TYPE "AdminAuditAction" AS ENUM (
    'APPROVE',
    'REJECT',
    'SUSPEND',
    'REACTIVATE'
);

CREATE TABLE "AdminAuditLog" (
    "id" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "entityType" "AdminAuditEntityType" NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" "AdminAuditAction" NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AdminAuditLog_entityType_entityId_createdAt_idx"
ON "AdminAuditLog"("entityType", "entityId", "createdAt");

CREATE INDEX "AdminAuditLog_adminId_createdAt_idx"
ON "AdminAuditLog"("adminId", "createdAt");

ALTER TABLE "AdminAuditLog"
ADD CONSTRAINT "AdminAuditLog_adminId_fkey"
FOREIGN KEY ("adminId") REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
