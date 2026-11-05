CREATE TYPE "StoreClosingStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'COMPLETED');
CREATE TABLE "store_closing_sessions" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "shop_id" UUID NOT NULL,
  "closing_date" DATE NOT NULL,
  "status" "StoreClosingStatus" NOT NULL DEFAULT 'DRAFT',
  "opening_cash" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "cash_sales" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "cash_refunds" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "cash_expenses" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "cash_deposits" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "cash_withdrawals" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "expected_cash" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "actual_cash" DECIMAL(14,2),
  "variance" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "payment_totals" JSONB,
  "variance_reason" TEXT,
  "submitted_by" UUID,
  "approved_by" UUID,
  "approved_at" TIMESTAMPTZ(6),
  "rejected_at" TIMESTAMPTZ(6),
  "rejection_reason" TEXT,
  "completed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "store_closing_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "store_closing_sessions_shop_id_closing_date_key" ON "store_closing_sessions"("shop_id", "closing_date");
CREATE INDEX "store_closing_sessions_company_id_status_closing_date_idx" ON "store_closing_sessions"("company_id", "status", "closing_date");
ALTER TABLE "store_closing_sessions" ADD CONSTRAINT "store_closing_sessions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "store_closing_sessions" ADD CONSTRAINT "store_closing_sessions_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON UPDATE CASCADE;
