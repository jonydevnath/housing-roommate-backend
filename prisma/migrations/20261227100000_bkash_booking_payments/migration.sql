-- CreateEnum
CREATE TYPE "BookingOutcome" AS ENUM ('RENTED', 'NOT_RENTED');

-- CreateEnum
CREATE TYPE "BookingOutcomeSource" AS ENUM ('RENTER', 'LANDLORD', 'TIMEOUT');

-- CreateEnum
CREATE TYPE "BookingOutcomeReason" AS ENUM ('TENANT_NOT_RESPONDING', 'TENANT_DOES_NOT_WANT_TO_RENT');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('NOT_REQUESTED', 'PENDING', 'SUCCEEDED');

-- AlterEnum
ALTER TYPE "BookingStatus" ADD VALUE 'REFUND_PENDING';

-- AlterEnum
ALTER TYPE "ListingStatus" ADD VALUE 'RESERVED';

-- AlterEnum
ALTER TYPE "PaymentStatus" ADD VALUE 'EXPIRED';

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "outcome" "BookingOutcome",
ADD COLUMN     "outcomeDeadline" TIMESTAMP(3),
ADD COLUMN     "outcomeReason" "BookingOutcomeReason",
ADD COLUMN     "outcomeReportedAt" TIMESTAMP(3),
ADD COLUMN     "outcomeSource" "BookingOutcomeSource";

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "callbackSignature" TEXT,
ADD COLUMN     "checkoutUrl" TEXT,
ADD COLUMN     "contactAccessKey" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "providerMaxRefundableAmount" DECIMAL(12,2),
ADD COLUMN     "providerPaymentId" TEXT,
ADD COLUMN     "refundAttemptedAt" TIMESTAMP(3),
ADD COLUMN     "refundStatus" "RefundStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
ADD COLUMN     "refundTrxId" TEXT;

-- CreateIndex
CREATE INDEX "Booking_status_outcomeDeadline_idx" ON "Booking"("status", "outcomeDeadline");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_providerPaymentId_key" ON "Payment"("providerPaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_contactAccessKey_key" ON "Payment"("contactAccessKey");

-- CreateIndex
CREATE INDEX "Payment_payerId_listingId_purpose_status_idx" ON "Payment"("payerId", "listingId", "purpose", "status");

-- CreateIndex
CREATE INDEX "Payment_status_expiresAt_idx" ON "Payment"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "Payment_refundStatus_refundAttemptedAt_idx" ON "Payment"("refundStatus", "refundAttemptedAt");
