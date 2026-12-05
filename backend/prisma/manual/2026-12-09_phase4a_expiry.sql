-- Phase 4a: supplement expiry / batch tracking on product variants.
-- Run once on Neon (SQL Editor) after 2026-12-08_phase3b_plans_cart_reminders.sql, before deploying this backend.
-- Safe on live data: only adds nullable columns, a column with a default, and an index.
BEGIN;

ALTER TABLE "ProductVariant" ADD COLUMN     "batchNo" TEXT,
ADD COLUMN     "expiryDate" DATE,
ADD COLUMN     "expiryHidden" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "ProductVariant_expiryDate_idx" ON "ProductVariant"("expiryDate");

COMMIT;
