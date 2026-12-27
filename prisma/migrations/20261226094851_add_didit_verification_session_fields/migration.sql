-- AlterTable
ALTER TABLE "IdentityVerification" ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "hostedUrl" TEXT,
ADD COLUMN     "lastEventAt" TIMESTAMP(3);
