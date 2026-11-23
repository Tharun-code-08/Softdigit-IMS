-- B4b: till shifts (an opening cash float and a closing count), the sales made in each shift, and a till
-- setting that sales need an open shift.
-- Adds a table and an enum, a nullable column on invoice_header (no rewrite) with its index, and a column
-- with a default on pos_profiles. Rollback: drop the invoice_header.pos_shift_id and
-- pos_profiles.requires_shift columns, then pos_shifts and the PosShiftStatus type.

-- CreateEnum
CREATE TYPE "PosShiftStatus" AS ENUM ('OPEN', 'CLOSED');

-- AlterTable
ALTER TABLE "invoice_header" ADD COLUMN     "pos_shift_id" UUID;

-- AlterTable
ALTER TABLE "pos_profiles" ADD COLUMN     "requires_shift" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "pos_shifts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "pos_profile_id" UUID,
    "business_date" DATE NOT NULL,
    "status" "PosShiftStatus" NOT NULL DEFAULT 'OPEN',
    "open_till" TEXT,
    "opening_cash" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "opened_by_id" UUID NOT NULL,
    "opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sales_count" INTEGER NOT NULL DEFAULT 0,
    "sales_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "payment_totals" JSONB,
    "cash_sales" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "expected_cash" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "actual_cash" DECIMAL(14,2),
    "variance" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "variance_reason" TEXT,
    "closed_by_id" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pos_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_shifts_company_id_shop_id_business_date_idx" ON "pos_shifts"("company_id", "shop_id", "business_date");

-- CreateIndex: one open shift per till (open_till is empty once a shift closes, and empty values never clash).
CREATE UNIQUE INDEX "pos_shifts_shop_id_open_till_key" ON "pos_shifts"("shop_id", "open_till");

-- CreateIndex
CREATE INDEX "invoice_header_pos_shift_id_idx" ON "invoice_header"("pos_shift_id");

-- AddForeignKey
ALTER TABLE "invoice_header" ADD CONSTRAINT "invoice_header_pos_shift_id_fkey" FOREIGN KEY ("pos_shift_id") REFERENCES "pos_shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_shifts" ADD CONSTRAINT "pos_shifts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_shifts" ADD CONSTRAINT "pos_shifts_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_shifts" ADD CONSTRAINT "pos_shifts_pos_profile_id_fkey" FOREIGN KEY ("pos_profile_id") REFERENCES "pos_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "pos_shifts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_pos_shifts_company ON "pos_shifts"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "pos_shifts" FORCE ROW LEVEL SECURITY;
