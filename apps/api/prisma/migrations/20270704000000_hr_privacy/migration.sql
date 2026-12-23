-- HR and payroll privacy:
--   * payroll:read (see salaries and payslips), payroll:manage (change pay, run payroll) and employee:private (bank
--     and ID numbers). OWNER holds all three, ACCOUNTANT may see salaries. ADMIN and API keys get none of them.
--   * bank and ID numbers move to employee_secrets, sealed with the vault key. SQL cannot use that key, so the API moves
--     the existing ones when it starts (employee-secrets.service.ts) and empties the old columns.
--   * hr_history keeps every change to staff and pay, and nobody can edit it.
--   * salary amounts leave the general audit log, which more people can read.
-- Can run twice. Rollback: older code ignores the new permissions, tables and history; it shows no bank or ID number for
-- people whose number has moved, and the amounts taken out of the audit log do not come back.

SELECT set_config('app.allow_unscoped_access', 'true', false);

-- By role name, not by another permission: every permission that OWNER and ACCOUNTANT share is held by ADMIN too.
UPDATE roles r
SET permissions = r.permissions || missing.perms, updated_at = now()
FROM (
  SELECT ro.id, jsonb_agg(t.perm ORDER BY t.perm) AS perms
  FROM roles ro
  JOIN (VALUES
    ('OWNER', 'payroll:read'), ('OWNER', 'payroll:manage'), ('OWNER', 'employee:private'), ('ACCOUNTANT', 'payroll:read')
  ) AS t(role, perm) ON ro.name::text = t.role AND NOT ro.permissions ? t.perm
  WHERE jsonb_typeof(ro.permissions) = 'array'
  GROUP BY ro.id
) AS missing
WHERE r.id = missing.id;

-- A company with its own list for ACCOUNTANT.
UPDATE system_settings s
SET value = jsonb_set(s.value, '{ACCOUNTANT}', (s.value -> 'ACCOUNTANT') || '["payroll:read"]'::jsonb), updated_at = now()
WHERE starts_with(s.key, 'role_permissions_v1:company:')
  AND jsonb_typeof(s.value -> 'ACCOUNTANT') = 'array'
  AND NOT (s.value -> 'ACCOUNTANT') ? 'payroll:read';

UPDATE audit_logs
SET old_values = CASE WHEN jsonb_typeof(old_values) = 'object' THEN old_values - 'amount' - 'netTotal' ELSE old_values END,
    new_values = CASE WHEN jsonb_typeof(new_values) = 'object' THEN new_values - 'amount' - 'netTotal' ELSE new_values END
WHERE entity_type IN ('EMPLOYEE_SALARY', 'PAYSLIP_Line', 'PAYROLL_RUN', 'PAYROLL_RUN_GENERATED', 'PAYROLL_RUN_PAID')
  AND ((jsonb_typeof(old_values) = 'object' AND old_values ?| ARRAY['amount', 'netTotal'])
    OR (jsonb_typeof(new_values) = 'object' AND new_values ?| ARRAY['amount', 'netTotal']));

SELECT set_config('app.allow_unscoped_access', '', false);

DO $$ BEGIN CREATE TYPE "EmployeeSecretKind" AS ENUM ('BANK_ACCOUNT', 'ID_PROOF'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "employee_secrets" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "kind" "EmployeeSecretKind" NOT NULL,
  "hint" VARCHAR(4) NOT NULL,
  "kek_id" VARCHAR(32) NOT NULL,
  "wrapped_key" TEXT NOT NULL,
  "ciphertext" TEXT NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "employee_secrets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "employee_secrets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "employee_secrets_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "employee_secrets_employee_id_kind_key" ON "employee_secrets"("employee_id", "kind");
CREATE INDEX IF NOT EXISTS "employee_secrets_company_id_idx" ON "employee_secrets"("company_id");
CREATE INDEX IF NOT EXISTS "employee_secrets_kek_id_idx" ON "employee_secrets"("kek_id");

CREATE TABLE IF NOT EXISTS "hr_history" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "actor_id" UUID NOT NULL,
  "employee_id" UUID,
  "run_id" UUID,
  "action" VARCHAR(40) NOT NULL,
  "changes" JSONB NOT NULL,
  "reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hr_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "hr_history_company_id_created_at_idx" ON "hr_history"("company_id", "created_at");
CREATE INDEX IF NOT EXISTS "hr_history_company_id_employee_id_created_at_idx" ON "hr_history"("company_id", "employee_id", "created_at");

DROP TRIGGER IF EXISTS trg_hr_history_append_only ON "hr_history";
CREATE TRIGGER trg_hr_history_append_only
  BEFORE UPDATE OR DELETE ON "hr_history"
  FOR EACH ROW EXECUTE FUNCTION trg_append_only_ledger();

-- Each row is visible to its own company only (or to system access).
DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'''
    || ' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['employee_secrets', 'hr_history'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%1$s_company ON %1$I', t);
    EXECUTE format('CREATE POLICY rls_%1$s_company ON %1$I USING %2$s WITH CHECK %2$s', t, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
