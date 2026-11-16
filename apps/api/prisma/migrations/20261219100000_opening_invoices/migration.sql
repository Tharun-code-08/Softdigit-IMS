-- Opening invoices and bills (accounting roadmap slice 8.2d): what customers owed and what was owed to suppliers when
-- the books started, taken on from a previous system as real documents (so they age, take payments and are dunned)
-- against Temporary Opening. They carry no lines or tax, and are left out of the GST registers and sales reports.

ALTER TABLE "invoice_header" ADD COLUMN IF NOT EXISTS "is_opening" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "supplier_bill_header" ADD COLUMN IF NOT EXISTS "is_opening" BOOLEAN NOT NULL DEFAULT false;
