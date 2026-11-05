-- RET-05 (#209): credit notes settle invoices. An invoice's open balance is
-- total - paid - credited; credit notes applied to it raise credited_value.
ALTER TABLE "invoice_header" ADD COLUMN "credited_value" DECIMAL(14,2) NOT NULL DEFAULT 0;
