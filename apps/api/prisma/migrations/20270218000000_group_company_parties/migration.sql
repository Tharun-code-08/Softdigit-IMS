-- Accounting roadmap 2, slice 10.2b: a customer or supplier can be another company of the same group. Group reports
-- take the amounts between the group's companies out through these links; nothing is posted. Additive only: two
-- nullable columns, cleared when the linked company is deleted.

ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "group_company_id" UUID;
ALTER TABLE "suppliers" ADD COLUMN IF NOT EXISTS "group_company_id" UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_group_company_id_fkey') THEN
    ALTER TABLE "customers" ADD CONSTRAINT "customers_group_company_id_fkey" FOREIGN KEY ("group_company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_group_company_id_fkey') THEN
    ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_group_company_id_fkey" FOREIGN KEY ("group_company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "customers_group_company_id_idx" ON "customers"("group_company_id");
CREATE INDEX IF NOT EXISTS "suppliers_group_company_id_idx" ON "suppliers"("group_company_id");
