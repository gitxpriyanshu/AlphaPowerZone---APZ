-- Phase 2b: courier (Shiprocket) shipment fields on orders, RTO order status, tracking events,
-- product packed weight. Run ONCE on production AFTER 2026-12-03_phase2a_invoices_notifications.sql and
-- BEFORE deploying branch feature/phase-2b-shipping. Only adds things; nothing is changed or deleted.
-- Note: ALTER TYPE ... ADD VALUE cannot run inside a transaction block on older Postgres, so it runs first.
ALTER TYPE "OrderStatus" ADD VALUE IF NOT EXISTS 'RTO';

BEGIN;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "awbCode" TEXT,
ADD COLUMN     "courierName" TEXT,
ADD COLUMN     "courierStatus" TEXT,
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "labelUrl" TEXT,
ADD COLUMN     "pickupScheduledAt" TIMESTAMP(3),
ADD COLUMN     "shippedAt" TIMESTAMP(3),
ADD COLUMN     "srOrderId" TEXT,
ADD COLUMN     "srShipmentId" TEXT,
ADD COLUMN     "trackingUrl" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "weightGrams" INTEGER;

-- CreateTable
CREATE TABLE "ShipmentEvent" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "activity" TEXT,
    "location" TEXT,
    "eventAt" TIMESTAMP(3) NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ShipmentEvent_dedupeKey_key" ON "ShipmentEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "ShipmentEvent_orderId_eventAt_idx" ON "ShipmentEvent"("orderId", "eventAt");

-- CreateIndex
CREATE UNIQUE INDEX "Order_awbCode_key" ON "Order"("awbCode");

-- AddForeignKey
ALTER TABLE "ShipmentEvent" ADD CONSTRAINT "ShipmentEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
