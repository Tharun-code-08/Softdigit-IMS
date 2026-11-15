-- E-way bills through the GST portal provider (accounting roadmap slice 4.5b).
--
-- A GST registration can have its e-way bills generated through the provider it e-invoices through (same verified
-- credentials); a bill generated that way records the provider, and one whose number was typed in keeps it null.

ALTER TABLE "gst_registrations" ADD COLUMN IF NOT EXISTS "ewaybill_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "eway_bills" ADD COLUMN IF NOT EXISTS "provider" TEXT;
