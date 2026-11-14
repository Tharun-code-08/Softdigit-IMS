-- Accounting roadmap slice 1.5: the company's PAN, checked before the books can be activated.
-- Additive and nullable; guarded so a re-run (or a database that already has it) is a no-op.
ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "pan" TEXT;
