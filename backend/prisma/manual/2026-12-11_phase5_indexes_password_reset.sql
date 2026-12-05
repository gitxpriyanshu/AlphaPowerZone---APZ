-- Phase 5: password reset by email, address history, and indexes for large order volumes.
-- Safe to run more than once. Run it in the Neon SQL editor (or psql) as ONE script.

-- 1. Password reset / change (customers)
BEGIN;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "passwordChangedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "resetTokenHash" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "resetTokenExpires" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "User_resetTokenHash_key" ON "User"("resetTokenHash");
-- Address book: addresses used by past orders are hidden instead of deleted/overwritten.
ALTER TABLE "Address" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
COMMIT;

-- 2. Indexes. Postgres does not index foreign keys by itself, so "my orders", the admin order list,
--    reports and review pages were scanning whole tables. CONCURRENTLY builds them without
--    blocking orders while they build (it cannot run inside BEGIN/COMMIT, so these stand alone).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_userId_createdAt_idx" ON "Order"("userId", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_status_createdAt_idx" ON "Order"("status", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_paymentStatus_createdAt_idx" ON "Order"("paymentStatus", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_createdAt_idx" ON "Order"("createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_invoiceDate_idx" ON "Order"("invoiceDate");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OrderItem_orderId_idx" ON "OrderItem"("orderId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OrderItem_productId_idx" ON "OrderItem"("productId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OrderItem_variantId_idx" ON "OrderItem"("variantId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Address_userId_idx" ON "Address"("userId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Review_productId_createdAt_idx" ON "Review"("productId", "createdAt");

-- 3. Reviews from customers who bought and received the product are "verified".
UPDATE "Review" r SET "isVerified" = true
WHERE r."isVerified" = false AND EXISTS (
  SELECT 1 FROM "Order" o JOIN "OrderItem" i ON i."orderId" = o.id
  WHERE o."userId" = r."userId" AND o.status = 'DELIVERED' AND i."productId" = r."productId"
);
