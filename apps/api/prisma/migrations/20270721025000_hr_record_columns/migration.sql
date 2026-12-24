-- HR: the father's or husband's name, and a version of each record. Apart from the documents, whose keys to employees take
-- a weaker lock first: somebody who saves an employee in that moment would then wait for this, and this for them. Idempotent.
--
-- Rollback: ALTER TABLE employees DROP COLUMN father_or_husband_name, DROP COLUMN father_or_husband, DROP COLUMN record_version;
--   DROP TYPE "HrFatherOrHusband".

DO $$ BEGIN CREATE TYPE "HrFatherOrHusband" AS ENUM ('FATHER', 'HUSBAND'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "father_or_husband_name" VARCHAR(150);
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "father_or_husband" "HrFatherOrHusband";
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "record_version" INTEGER NOT NULL DEFAULT 1;
