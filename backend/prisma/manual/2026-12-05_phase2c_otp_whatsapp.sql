-- Phase 2c: mobile OTP login (verified mobile on users, passwordless accounts, OTP codes),
-- WhatsApp opt-in and COD confirmation on orders. Run ONCE on production AFTER
-- 2026-12-04_phase2b_shipping.sql and BEFORE deploying branch feature/phase-2c-otp-whatsapp.
-- Only adds columns/tables and makes User.password optional; no data is changed or deleted.
BEGIN;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "codConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "notifyWhatsapp" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "mobile" TEXT,
ADD COLUMN     "mobileVerifiedAt" TIMESTAMP(3),
ALTER COLUMN "password" DROP NOT NULL;

-- CreateTable
CREATE TABLE "OtpChallenge" (
    "id" TEXT NOT NULL,
    "mobile" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OtpChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OtpChallenge_mobile_createdAt_idx" ON "OtpChallenge"("mobile", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "User_mobile_key" ON "User"("mobile");


COMMIT;
