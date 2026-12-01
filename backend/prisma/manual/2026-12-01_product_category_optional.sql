-- Run ONCE on the production database before deploying branch security/phase-0-fixes.
-- Makes Product.categoryId optional so a category can be deleted without deleting its products
-- (products are set to "no category" instead). Safe to run: no data is changed or removed.
-- This project's DB is managed with `prisma db push`; prisma/migrations is out of date, so do NOT run `prisma migrate deploy` against production.
BEGIN;
ALTER TABLE "Product" ALTER COLUMN "categoryId" DROP NOT NULL;
ALTER TABLE "Product" DROP CONSTRAINT IF EXISTS "Product_categoryId_fkey";
ALTER TABLE "Product" ADD CONSTRAINT "Product_categoryId_fkey"
  FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE;
COMMIT;
