-- Accounting roadmap slice 3.4a: the company's default aging buckets (days) for
-- receivable and payable aging reports; a report may ask for others.
ALTER TABLE "accounting_settings" ADD COLUMN IF NOT EXISTS "aging_buckets" INTEGER[] NOT NULL DEFAULT ARRAY[30, 60, 90, 120];
