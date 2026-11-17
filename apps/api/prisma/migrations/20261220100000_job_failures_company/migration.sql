-- B1.5: tie a failed background job to the company it worked for, so each
-- company's admins can see (and retry) their own failures. Additive only:
-- existing rows keep NULL and stay visible to platform operators alone.
ALTER TABLE "job_failures" ADD COLUMN IF NOT EXISTS "company_id" UUID;

CREATE INDEX IF NOT EXISTS "job_failures_company_id_failed_at_idx" ON "job_failures"("company_id", "failed_at");
