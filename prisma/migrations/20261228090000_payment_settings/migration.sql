-- CreateTable
CREATE TABLE "PaymentSetting" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "contactAccessFee" DECIMAL(12,2) NOT NULL DEFAULT 30.00,
    "bookingDeposit" DECIMAL(12,2) NOT NULL DEFAULT 2000.00,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentSetting_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "PaymentSetting"
    ADD CONSTRAINT "PaymentSetting_singleton_check" CHECK ("id" = 1);
