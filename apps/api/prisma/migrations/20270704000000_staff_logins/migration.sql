-- HR app, joining: the invitation of an employee by mobile number and the login it becomes, and the row of the role
-- STAFF (its enum value came with 20270703100000_role_staff). Idempotent.
--
-- Release order: the server that knows the role STAFF must already be running. An older one cannot list roles once this
-- row exists.
-- Rollback: DROP TABLE staff_logins; ALTER TABLE auth_challenges DROP COLUMN sign_in_method; and, while no membership uses it, DELETE FROM roles WHERE name = 'STAFF';

INSERT INTO roles (id, name, permissions, created_at, updated_at)
VALUES (gen_random_uuid(), 'STAFF', '[]'::jsonb, now(), now())
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS "staff_logins" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "phone_e164" VARCHAR(20) NOT NULL,
    "user_id" UUID,
    "invited_by_id" UUID,
    "invited_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "joined_at" TIMESTAMPTZ(6),
    "joined_by" VARCHAR(10),
    "code_hash" VARCHAR(64),
    "code_expires_at" TIMESTAMPTZ(6),
    "code_attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "staff_logins_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staff_logins_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "staff_logins_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "staff_logins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "staff_logins_employee_id_key" ON "staff_logins"("employee_id");
CREATE UNIQUE INDEX IF NOT EXISTS "staff_logins_company_id_phone_e164_key" ON "staff_logins"("company_id", "phone_e164");
CREATE INDEX IF NOT EXISTS "staff_logins_phone_e164_idx" ON "staff_logins"("phone_e164");
CREATE INDEX IF NOT EXISTS "staff_logins_user_id_idx" ON "staff_logins"("user_id");

-- An HR app sign-in with two-step keeps knowing that the number was proven.
ALTER TABLE "auth_challenges" ADD COLUMN IF NOT EXISTS "sign_in_method" VARCHAR(20);

-- Tenant isolation (fail closed, company scoped), as for employees.
DO $$
DECLARE
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  ALTER TABLE staff_logins ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS rls_staff_logins_company ON staff_logins;
  EXECUTE format('CREATE POLICY rls_staff_logins_company ON staff_logins USING %1$s WITH CHECK %1$s', cond);
  ALTER TABLE staff_logins FORCE ROW LEVEL SECURITY;
END $$;
