-- An invitation to work for HR alone: the login gets the staff role, which takes no paid place, and the HR mark. The
-- Owner says which staff record is the person's own, so that nobody in HR changes their own pay with a second login.
-- Idempotent.
--
-- Rollback: ALTER TABLE user_invitations DROP COLUMN is_hr, DROP COLUMN employee_id;
--           ALTER TABLE company_memberships DROP COLUMN own_employee_id;
-- An older server makes a plain staff login from such an invitation. The Owner then gives the HR role to it.

ALTER TABLE "user_invitations" ADD COLUMN IF NOT EXISTS "is_hr" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "user_invitations" ADD COLUMN IF NOT EXISTS "employee_id" UUID;
ALTER TABLE "company_memberships" ADD COLUMN IF NOT EXISTS "own_employee_id" UUID;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_invitations_employee_id_fkey') THEN
    ALTER TABLE "user_invitations" ADD CONSTRAINT "user_invitations_employee_id_fkey"
      FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_memberships_own_employee_id_fkey') THEN
    ALTER TABLE "company_memberships" ADD CONSTRAINT "company_memberships_own_employee_id_fkey"
      FOREIGN KEY ("own_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "user_invitations_employee_id_idx" ON "user_invitations"("employee_id");
CREATE INDEX IF NOT EXISTS "company_memberships_own_employee_id_idx" ON "company_memberships"("own_employee_id");
