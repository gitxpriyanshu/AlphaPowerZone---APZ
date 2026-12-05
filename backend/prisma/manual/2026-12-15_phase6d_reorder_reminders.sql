-- Phase 6d: "Buy again" and "Running low? Reorder" reminders.
-- Run once on Neon (SQL Editor) after 2026-12-14_phase6c_combos.sql, before deploying this backend.
-- Safe on live data: new columns are empty (or true for the email setting), plus one new table.
-- Nothing is sent until you set "lasts about N days" on a category or product in the dashboard.
BEGIN;

-- AlterTable
ALTER TABLE "User" ADD COLUMN "emailReorderReminders" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN "reorderDays" INTEGER;

-- AlterTable
ALTER TABLE "Category" ADD COLUMN "reorderDays" INTEGER;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN "reorderScheduledAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN "reorderDueAt" TIMESTAMP(3),
ADD COLUMN "reorderHandledAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ReorderReminder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channels" TEXT[],
    "productIds" TEXT[],
    "itemCount" INTEGER NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "orderId" TEXT,
    "reorderedAt" TIMESTAMP(3),

    CONSTRAINT "ReorderReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReorderReminder_userId_sentAt_idx" ON "ReorderReminder"("userId", "sentAt");

-- CreateIndex
CREATE INDEX "ReorderReminder_sentAt_idx" ON "ReorderReminder"("sentAt");

-- AddForeignKey
ALTER TABLE "ReorderReminder" ADD CONSTRAINT "ReorderReminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;

-- Indexes on the big order tables are built without locking them (run these two on their own,
-- outside a transaction; the Neon SQL Editor does this when you run them separately).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_reorderScheduledAt_deliveredAt_idx" ON "Order"("reorderScheduledAt", "deliveredAt");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "OrderItem_reorderHandledAt_reorderDueAt_idx" ON "OrderItem"("reorderHandledAt", "reorderDueAt");
