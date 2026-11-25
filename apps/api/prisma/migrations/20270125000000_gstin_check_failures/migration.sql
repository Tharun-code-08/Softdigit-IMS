-- B5.3: party GSTIN status. A new table, with forced row-level security per company, for party GSTINs the GST portal
-- refused on their last check, so the report shows them and the nightly check does not ask again for a week. Nothing
-- else changes; gstin_lookups (the successful checks) is untouched.
-- Backup: none needed (a new table only).
-- Rollback: DROP TABLE gstin_check_failures; (the next check simply asks the portal about those GSTINs again).

-- CreateTable
CREATE TABLE "gstin_check_failures" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "gstin" TEXT NOT NULL,
    "error_code" TEXT,
    "error_message" TEXT NOT NULL,
    "failed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gstin_check_failures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "gstin_check_failures_company_id_gstin_key" ON "gstin_check_failures"("company_id", "gstin");

-- AddForeignKey
ALTER TABLE "gstin_check_failures" ADD CONSTRAINT "gstin_check_failures_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "gstin_check_failures" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_gstin_check_failures_company ON "gstin_check_failures"
  USING (current_setting('app.allow_unscoped_access', true) = 'true'
         OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true'
              OR "company_id" = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "gstin_check_failures" FORCE ROW LEVEL SECURITY;
