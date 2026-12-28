CREATE TYPE "ContactAccessComplaintReason" AS ENUM (
    'ALREADY_RENTED',
    'HOST_UNRESPONSIVE'
);

CREATE TYPE "ContactAccessComplaintStatus" AS ENUM (
    'PENDING_REVIEW',
    'REFUND_PENDING',
    'REFUNDED',
    'REJECTED'
);

ALTER TYPE "AdminAuditEntityType" ADD VALUE 'CONTACT_ACCESS_COMPLAINT';

ALTER TABLE "Listing"
ADD COLUMN "availabilityConfirmedAt" TIMESTAMP(3),
ADD COLUMN "availabilityReminderSentAt" TIMESTAMP(3),
ADD COLUMN "availabilityReminderClaimedAt" TIMESTAMP(3);

UPDATE "Listing"
SET "availabilityConfirmedAt" = CURRENT_TIMESTAMP
WHERE "status" = 'ACTIVE';

CREATE TABLE "ContactAccessComplaint" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "reason" "ContactAccessComplaintReason" NOT NULL,
    "details" TEXT,
    "status" "ContactAccessComplaintStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "listingWasActive" BOOLEAN NOT NULL DEFAULT false,
    "reviewerId" TEXT,
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContactAccessComplaint_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContactAccessComplaint_paymentId_key"
ON "ContactAccessComplaint"("paymentId");

CREATE INDEX "ContactAccessComplaint_status_createdAt_idx"
ON "ContactAccessComplaint"("status", "createdAt");

CREATE INDEX "ContactAccessComplaint_listingId_status_idx"
ON "ContactAccessComplaint"("listingId", "status");

CREATE INDEX "ContactAccessComplaint_reporterId_createdAt_idx"
ON "ContactAccessComplaint"("reporterId", "createdAt");

CREATE INDEX "Listing_status_availabilityConfirmedAt_idx"
ON "Listing"("status", "availabilityConfirmedAt");

ALTER TABLE "ContactAccessComplaint"
ADD CONSTRAINT "ContactAccessComplaint_paymentId_fkey"
FOREIGN KEY ("paymentId") REFERENCES "Payment"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ContactAccessComplaint"
ADD CONSTRAINT "ContactAccessComplaint_listingId_fkey"
FOREIGN KEY ("listingId") REFERENCES "Listing"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ContactAccessComplaint"
ADD CONSTRAINT "ContactAccessComplaint_reporterId_fkey"
FOREIGN KEY ("reporterId") REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ContactAccessComplaint"
ADD CONSTRAINT "ContactAccessComplaint_reviewerId_fkey"
FOREIGN KEY ("reviewerId") REFERENCES "User"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
