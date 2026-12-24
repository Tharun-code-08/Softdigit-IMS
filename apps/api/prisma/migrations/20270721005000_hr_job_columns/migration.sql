-- HR: the columns that the job history adds to tables in daily use. Apart from its lines, which take longer to write:
-- this lock keeps everybody waiting who is signed in, and so it has to be short. Idempotent.
--
-- Rollback: ALTER TABLE hr_home_shops DROP COLUMN applied, DROP COLUMN reason, DROP COLUMN entered_by_id, DROP COLUMN entered_at;
--   ALTER TABLE employees DROP COLUMN job_version;
--   ALTER TABLE company_memberships DROP COLUMN work_ended_at, DROP COLUMN sends_until;

-- applied: the line has reached the employee's record. An older server writes only lines that have.
ALTER TABLE "hr_home_shops" ADD COLUMN IF NOT EXISTS "applied" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "hr_home_shops" ADD COLUMN IF NOT EXISTS "reason" VARCHAR(500);
ALTER TABLE "hr_home_shops" ADD COLUMN IF NOT EXISTS "entered_by_id" UUID;
ALTER TABLE "hr_home_shops" ADD COLUMN IF NOT EXISTS "entered_at" TIMESTAMPTZ(6);
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "job_version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "company_memberships" ADD COLUMN IF NOT EXISTS "work_ended_at" TIMESTAMPTZ(6);
ALTER TABLE "company_memberships" ADD COLUMN IF NOT EXISTS "sends_until" TIMESTAMPTZ(6);
