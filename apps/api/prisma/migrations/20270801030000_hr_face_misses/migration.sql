-- HR: when a check-in got the mark of another face, and the days on which somebody could not register because the service or
-- the server did not answer. Idempotent.
--
-- Rollback: DROP TABLE hr_face_misses; ALTER TABLE hr_punches DROP COLUMN face_at;

ALTER TABLE "hr_punches" ADD COLUMN IF NOT EXISTS "face_at" TIMESTAMPTZ(6);

CREATE TABLE IF NOT EXISTS "hr_face_misses" (
    "employee_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "company_id" UUID NOT NULL,
    CONSTRAINT "hr_face_misses_pkey" PRIMARY KEY ("employee_id", "day"),
    CONSTRAINT "hr_face_misses_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "hr_face_misses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "hr_face_misses_company_id_day_idx" ON "hr_face_misses"("company_id", "day");

-- Tenant isolation (fail closed, company scoped), as for hr_faces.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE hr_face_misses ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_hr_face_misses_company ON hr_face_misses;
  EXECUTE format('CREATE POLICY rls_hr_face_misses_company ON hr_face_misses USING %s WITH CHECK %s', cond, cond);
  ALTER TABLE hr_face_misses FORCE ROW LEVEL SECURITY;
END $$;
