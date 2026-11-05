ALTER TYPE "StockCountStatus" ADD VALUE IF NOT EXISTS 'DRAFT';
ALTER TYPE "StockCountStatus" ADD VALUE IF NOT EXISTS 'COUNTING';
ALTER TYPE "StockCountStatus" ADD VALUE IF NOT EXISTS 'SUBMITTED';
ALTER TYPE "StockCountStatus" ADD VALUE IF NOT EXISTS 'PENDING_APPROVAL';
ALTER TYPE "StockCountStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
ALTER TYPE "StockCountStatus" ADD VALUE IF NOT EXISTS 'POSTED';

ALTER TABLE "stock_count_sessions"
  ADD COLUMN IF NOT EXISTS "count_type" TEXT NOT NULL DEFAULT 'FULL',
  ADD COLUMN IF NOT EXISTS "category_filter" TEXT,
  ADD COLUMN IF NOT EXISTS "assigned_counter_ids" JSONB,
  ADD COLUMN IF NOT EXISTS "approval_assignee_id" UUID,
  ADD COLUMN IF NOT EXISTS "approval_id" UUID,
  ADD COLUMN IF NOT EXISTS "submitted_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "rejected_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "rejected_by" UUID,
  ADD COLUMN IF NOT EXISTS "rejection_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "posted_at" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX IF NOT EXISTS "stock_count_sessions_approval_id_key" ON "stock_count_sessions"("approval_id");
CREATE INDEX IF NOT EXISTS "stock_count_sessions_shop_id_status_idx" ON "stock_count_sessions"("shop_id", "status");

ALTER TABLE "stock_count_items"
  ADD COLUMN IF NOT EXISTS "variance_reason" TEXT,
  ADD COLUMN IF NOT EXISTS "notes" TEXT,
  ADD COLUMN IF NOT EXISTS "counted_by" UUID;
