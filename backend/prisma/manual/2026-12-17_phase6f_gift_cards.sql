-- Phase 6f: gift cards.
-- Run once on Neon (SQL Editor) after 2026-12-16_phase6e_rewards_referrals.sql, before deploying this backend.
-- Safe on live data: two new Order columns (empty / 0) plus two new tables.
-- Codes are stored only as a hash; a card's balance is worked out from its orders, never stored.
BEGIN;

-- CreateEnum
CREATE TYPE "GiftCardStatus" AS ENUM ('PENDING', 'ACTIVE', 'VOID');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "giftCardAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "giftCardId" TEXT;

-- CreateTable
CREATE TABLE "GiftCard" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT,
    "last4" TEXT,
    "amount" DOUBLE PRECISION NOT NULL,
    "status" "GiftCardStatus" NOT NULL DEFAULT 'PENDING',
    "buyerId" TEXT,
    "senderName" TEXT NOT NULL,
    "recipientName" TEXT NOT NULL,
    "recipientEmail" TEXT NOT NULL,
    "message" TEXT,
    "razorpayOrderId" TEXT,
    "razorpayPaymentId" TEXT,
    "paidAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "issuedById" TEXT,
    "note" TEXT,
    "voidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GiftCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GiftCardCredit" (
    "id" TEXT NOT NULL,
    "giftCardId" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "key" TEXT NOT NULL,
    "orderId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GiftCardCredit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GiftCard_codeHash_key" ON "GiftCard"("codeHash");

-- CreateIndex
CREATE UNIQUE INDEX "GiftCard_razorpayOrderId_key" ON "GiftCard"("razorpayOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "GiftCard_razorpayPaymentId_key" ON "GiftCard"("razorpayPaymentId");

-- CreateIndex
CREATE INDEX "GiftCard_status_createdAt_idx" ON "GiftCard"("status", "createdAt");

-- CreateIndex
CREATE INDEX "GiftCard_buyerId_createdAt_idx" ON "GiftCard"("buyerId", "createdAt");

-- CreateIndex
CREATE INDEX "GiftCard_recipientEmail_idx" ON "GiftCard"("recipientEmail");

-- CreateIndex
CREATE UNIQUE INDEX "GiftCardCredit_key_key" ON "GiftCardCredit"("key");

-- CreateIndex
CREATE INDEX "GiftCardCredit_giftCardId_idx" ON "GiftCardCredit"("giftCardId");

-- CreateIndex
CREATE INDEX "GiftCardCredit_orderId_idx" ON "GiftCardCredit"("orderId");

-- CreateIndex
CREATE INDEX "Order_giftCardId_idx" ON "Order"("giftCardId");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_giftCardId_fkey" FOREIGN KEY ("giftCardId") REFERENCES "GiftCard"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftCard" ADD CONSTRAINT "GiftCard_buyerId_fkey" FOREIGN KEY ("buyerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftCardCredit" ADD CONSTRAINT "GiftCardCredit_giftCardId_fkey" FOREIGN KEY ("giftCardId") REFERENCES "GiftCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftCardCredit" ADD CONSTRAINT "GiftCardCredit_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;


COMMIT;
