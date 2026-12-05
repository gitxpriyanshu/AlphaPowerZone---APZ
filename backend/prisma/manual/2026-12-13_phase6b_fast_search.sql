-- Phase 6b: fast, ranked product search.
-- Run once on Neon (SQL Editor) after 2026-12-12_phase6a_size_charts_questions.sql, before deploying this backend.
-- Safe on live data: adds the pg_trgm extension, one column with an empty default, and one index.
-- Run the whole file as one script. The index is built CONCURRENTLY (no table lock), so it is
-- outside the BEGIN/COMMIT block.
-- The new backend fills in "searchText" for every product by itself when it starts.

BEGIN;

-- CreateExtension (Neon supports pg_trgm)
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- AlterTable
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "searchText" TEXT NOT NULL DEFAULT '';

COMMIT;

-- CreateIndex
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Product_searchText_idx" ON "Product" USING GIN ("searchText" gin_trgm_ops);
