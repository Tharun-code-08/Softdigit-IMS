-- Accounting roadmap slice 4.2c: GST on returns to suppliers.
--  * supplier_bill_items.gr_item_id: the goods-receipt line a bill line bills, so a return of those goods takes
--    the bill's price and GST for it (bills from before this slice are matched by product).
--  * supplier_returns: the value before GST, its CGST/SGST/IGST/cess, and whether it went back against a
--    reverse-charge bill; total_value is now what the supplier owes back, GST included.
--  * supplier_return_items: each line's GST, and whether the bill claimed its input tax.

ALTER TABLE "supplier_bill_items" ADD COLUMN IF NOT EXISTS "gr_item_id" UUID;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'supplier_bill_items_gr_item_id_fkey') THEN
    ALTER TABLE "supplier_bill_items" ADD CONSTRAINT "supplier_bill_items_gr_item_id_fkey"
      FOREIGN KEY ("gr_item_id") REFERENCES "goods_receipt_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "supplier_bill_items_gr_item_id_idx" ON "supplier_bill_items"("gr_item_id");

ALTER TABLE "supplier_returns"
  ADD COLUMN IF NOT EXISTS "taxable_value" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "total_cgst" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "total_sgst" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "total_igst" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "total_cess" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "reverse_charge" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "supplier_return_items"
  ADD COLUMN IF NOT EXISTS "gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "cgst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "sgst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "igst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "cess_rate" DECIMAL(7,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "cess_per_unit" DECIMAL(14,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "cess_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "itc_eligible" BOOLEAN NOT NULL DEFAULT true;
