-- HR: what a person answered to the face check, the one registered picture of each person, and the check-ins whose photo is
-- still to be compared with it. Idempotent.
--
-- Rollback: DROP TABLE hr_face_checks, hr_faces, hr_face_steps; DROP TYPE "HrFaceStepKind";
--   Delete the files under tenant-<company>/hr-faces first: without the rows nothing finds them.

DO $$ BEGIN CREATE TYPE "HrFaceStepKind" AS ENUM ('AGREED', 'REFUSED', 'AGAIN'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Rows are only added. AGAIN: HR asked for a new picture. rule_id: the way of checking in that a refusal set.
CREATE TABLE IF NOT EXISTS "hr_face_steps" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "kind" "HrFaceStepKind" NOT NULL,
    "notice" VARCHAR(40),
    "at" TIMESTAMPTZ(6) NOT NULL,
    "by_id" UUID,
    "rule_id" UUID,
    CONSTRAINT "hr_face_steps_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_face_steps_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_face_steps_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_face_steps_by_id_fkey" FOREIGN KEY ("by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "hr_face_steps_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "hr_check_in_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- The row comes before the file, so an upload that broke off leaves no file without a row. The file is encrypted, and its
-- key is here, sealed with the vault. kept: this is the picture of the person; the others are on their way out.
CREATE TABLE IF NOT EXISTS "hr_faces" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "registered_at" TIMESTAMPTZ(6) NOT NULL,
    "kept" BOOLEAN NOT NULL DEFAULT false,
    "storage_key" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "kek_id" VARCHAR(32) NOT NULL,
    "wrapped_key" TEXT NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6),
    "confirmed_by_id" UUID,
    CONSTRAINT "hr_faces_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "hr_faces_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_faces_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_faces_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- A row stands for a photo that waits, and goes with its result.
CREATE TABLE IF NOT EXISTS "hr_face_checks" (
    "punch_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "since" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "hr_face_checks_pkey" PRIMARY KEY ("punch_id"),
    CONSTRAINT "hr_face_checks_punch_id_fkey" FOREIGN KEY ("punch_id") REFERENCES "hr_punches"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_face_checks_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "hr_face_steps_employee_id_at_idx" ON "hr_face_steps"("employee_id", "at");
CREATE INDEX IF NOT EXISTS "hr_face_steps_company_id_idx" ON "hr_face_steps"("company_id");
CREATE INDEX IF NOT EXISTS "hr_face_steps_by_id_idx" ON "hr_face_steps"("by_id");
CREATE INDEX IF NOT EXISTS "hr_face_steps_rule_id_idx" ON "hr_face_steps"("rule_id");
CREATE INDEX IF NOT EXISTS "hr_faces_employee_id_idx" ON "hr_faces"("employee_id");
CREATE INDEX IF NOT EXISTS "hr_faces_company_id_idx" ON "hr_faces"("company_id");
CREATE INDEX IF NOT EXISTS "hr_faces_confirmed_by_id_idx" ON "hr_faces"("confirmed_by_id");
CREATE INDEX IF NOT EXISTS "hr_face_checks_company_id_since_idx" ON "hr_face_checks"("company_id", "since");

-- Tenant isolation (fail closed, company scoped), as for the check-ins.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['hr_face_steps', 'hr_faces', 'hr_face_checks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || tbl || '_company', tbl);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || tbl || '_company', tbl, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
