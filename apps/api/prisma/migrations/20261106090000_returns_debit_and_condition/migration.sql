-- RET-06 (#210): supplier returns debit their bill; returned goods carry a condition.
CREATE TYPE "ReturnCondition" AS ENUM ('SELLABLE', 'DAMAGED');

ALTER TABLE "customer_return_items" ADD COLUMN "condition" "ReturnCondition" NOT NULL DEFAULT 'SELLABLE';

ALTER TABLE "supplier_bill_header" ADD COLUMN "debited_value" DECIMAL(14,2) NOT NULL DEFAULT 0;

ALTER TABLE "supplier_returns" ADD COLUMN "debited_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "supplier_returns" ADD COLUMN "supplier_bill_id" UUID;
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_supplier_bill_id_fkey"
  FOREIGN KEY ("supplier_bill_id") REFERENCES "supplier_bill_header"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "supplier_returns_supplier_bill_id_idx" ON "supplier_returns"("supplier_bill_id");
