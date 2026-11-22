-- TDS challans (slice 9.5, review fixes): a challan of interest (section 201(1A)) or a late filing fee (section 234E)
-- alone pays no TDS, so no deduction places it in a quarter's Form 26Q. It says which quarter's return it is for: 1 to 4
-- of its assessment year's financial year. Existing challans all pay TDS and keep none.
ALTER TABLE "tds_challans" ADD COLUMN IF NOT EXISTS "quarter" SMALLINT;

DO $$
BEGIN
  ALTER TABLE "tds_challans" ADD CONSTRAINT "tds_challans_quarter_check" CHECK ("quarter" BETWEEN 1 AND 4);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
