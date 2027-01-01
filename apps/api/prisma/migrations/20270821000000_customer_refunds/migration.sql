-- A customer return keeps which line of the bill it returns and how much went back into stock. Cash handed back
-- for a return is written down, and the till shift and the day closing count it.
-- New columns and one new table. Rollback: drop them.

-- AlterTable
ALTER TABLE "customer_return_items" ADD COLUMN "bill_line_no" INTEGER,
ADD COLUMN "stocked_quantity" DECIMAL(12,3);

-- AlterTable
ALTER TABLE "pos_shifts" ADD COLUMN "cash_refunds" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "customer_refunds" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "credit_note_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" TEXT NOT NULL,
    "refund_date" DATE NOT NULL,
    "pos_shift_id" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "customer_refunds_company_id_idx" ON "customer_refunds"("company_id");

-- CreateIndex
CREATE INDEX "customer_refunds_shop_id_refund_date_idx" ON "customer_refunds"("shop_id", "refund_date");

-- CreateIndex
CREATE INDEX "customer_refunds_return_id_idx" ON "customer_refunds"("return_id");

-- CreateIndex
CREATE INDEX "customer_refunds_credit_note_id_idx" ON "customer_refunds"("credit_note_id");

-- CreateIndex
CREATE INDEX "customer_refunds_invoice_id_idx" ON "customer_refunds"("invoice_id");

-- CreateIndex
CREATE INDEX "customer_refunds_pos_shift_id_idx" ON "customer_refunds"("pos_shift_id");

-- AddForeignKey
ALTER TABLE "customer_refunds" ADD CONSTRAINT "customer_refunds_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_refunds" ADD CONSTRAINT "customer_refunds_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_refunds" ADD CONSTRAINT "customer_refunds_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "customer_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_refunds" ADD CONSTRAINT "customer_refunds_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_refunds" ADD CONSTRAINT "customer_refunds_pos_shift_id_fkey" FOREIGN KEY ("pos_shift_id") REFERENCES "pos_shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "customer_refunds" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_customer_refunds_company ON "customer_refunds"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "customer_refunds" FORCE ROW LEVEL SECURITY;
