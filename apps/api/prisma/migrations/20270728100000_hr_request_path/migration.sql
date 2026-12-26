-- HR: who has a request of a person and since when, what its company had chosen when it came, and a line in hr_requests for
-- each request for a correction. Every new column can stay empty or has a default, so an older server goes on writing. Idempotent.
--
-- Going back: deploy the older server. For corrections it reads and writes hr_correction_requests, where the newer server keeps
-- the answer too, and the trigger below brings into hr_requests what it writes. It shows every correction that waits to HR,
-- also one that waits for a manager. Leave that waits stays as it is and nobody sees it there: decide it before, or after coming
-- back. DROP these only when the newer server does not come back, because who had a request stands nowhere else:
--   DROP TRIGGER trg_hr_correction_requests_line ON hr_correction_requests; DROP FUNCTION trg_hr_correction_line, hr_correction_turn;
--   ALTER TABLE hr_correction_requests DROP CONSTRAINT hr_correction_requests_id_fkey;
--   SELECT set_config('app.allow_unscoped_access', 'true', false); (or the next statement finds no line, or may not delete the steps)
--   DELETE FROM hr_requests WHERE kind = 'CORRECTION';
--   ALTER TABLE hr_requests DROP COLUMN received_at, DROP COLUMN path, DROP COLUMN waiting_as, DROP COLUMN approver_id, DROP COLUMN waiting_since,
--     DROP COLUMN reminded_at, DROP COLUMN moved_at, DROP COLUMN owner_told_at, DROP COLUMN unanswered;
--   ALTER TABLE hr_request_steps DROP COLUMN by_as, DROP COLUMN in_place_of_id, DROP COLUMN waits_as, DROP COLUMN waits_for_id;
--   ALTER TABLE hr_leave_requests DROP COLUMN not_enough; DROP TYPE "HrRequestPath", "HrRequestTurn", "HrLeaveNotEnough";

DO $$ BEGIN CREATE TYPE "HrRequestPath" AS ENUM ('MANAGER', 'HR_ONLY', 'MANAGER_THEN_HR'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrRequestTurn" AS ENUM ('MANAGER', 'HR', 'OWNER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "HrLeaveNotEnough" AS ENUM ('UNPAID', 'REFUSE'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- path is empty for what was recorded at once. waiting_as and approver_id are filled only while it waits. approver_id is a plain
-- id: a login that is gone is found by the job, which picks somebody else.
ALTER TABLE "hr_requests"
    ADD COLUMN IF NOT EXISTS "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN IF NOT EXISTS "path" "HrRequestPath",
    ADD COLUMN IF NOT EXISTS "waiting_as" "HrRequestTurn",
    ADD COLUMN IF NOT EXISTS "approver_id" UUID,
    ADD COLUMN IF NOT EXISTS "waiting_since" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "reminded_at" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "moved_at" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "owner_told_at" TIMESTAMPTZ(6),
    ADD COLUMN IF NOT EXISTS "unanswered" JSONB;
ALTER TABLE "hr_requests" DROP CONSTRAINT IF EXISTS "hr_requests_waiting_check";
ALTER TABLE "hr_requests" ADD CONSTRAINT "hr_requests_waiting_check" CHECK (
    CASE "status"
        WHEN 'WAITING' THEN "path" IS NOT NULL AND "waiting_as" IS NOT NULL AND "waiting_since" IS NOT NULL
        ELSE "waiting_as" IS NULL AND "approver_id" IS NULL
    END
);

-- by_as: as what the person did it. in_place_of_id: the manager whose turn it was. waits_*: who has it after the step.
ALTER TABLE "hr_request_steps"
    ADD COLUMN IF NOT EXISTS "by_as" "HrRequestTurn",
    ADD COLUMN IF NOT EXISTS "in_place_of_id" UUID,
    ADD COLUMN IF NOT EXISTS "waits_as" "HrRequestTurn",
    ADD COLUMN IF NOT EXISTS "waits_for_id" UUID;

-- What happens with days that the balance does not cover, as the company had chosen when the request came.
ALTER TABLE "hr_leave_requests" ADD COLUMN IF NOT EXISTS "not_enough" "HrLeaveNotEnough";

CREATE INDEX IF NOT EXISTS "hr_requests_company_id_status_decided_at_idx" ON "hr_requests"("company_id", "status", "decided_at");
CREATE INDEX IF NOT EXISTS "hr_requests_approver_id_idx" ON "hr_requests"("approver_id");
CREATE INDEX IF NOT EXISTS "hr_request_steps_waits_for_id_idx" ON "hr_request_steps"("waits_for_id");

-- Who decides about a correction where no manager does: the Owner about somebody who works for HR, otherwise HR.
CREATE OR REPLACE FUNCTION hr_correction_turn(company UUID, person UUID) RETURNS "HrRequestTurn" LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM employees e JOIN company_memberships m ON m.company_id = e.company_id AND (m.user_id = e.user_id OR m.own_employee_id = e.id)
    WHERE e.id = person AND e.company_id = company AND m.is_hr
  ) THEN 'OWNER'::"HrRequestTurn" ELSE 'HR'::"HrRequestTurn" END
$$;

-- For an older server that runs during a release: it writes hr_correction_requests alone. The newer one writes both, its own line
-- first, and then this changes nothing. Before the row, because the row points to its line.
CREATE OR REPLACE FUNCTION trg_hr_correction_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO hr_requests AS r (id, company_id, employee_id, kind, status, key, reason, asked_at, received_at, decided_at, decided_by_id, path, waiting_as, waiting_since)
  VALUES (NEW.id, NEW.company_id, NEW.employee_id, 'CORRECTION', NEW.status, NEW.key, NEW.reason, NEW.asked_at, NEW.asked_at, NEW.decided_at, NEW.decided_by_id, 'HR_ONLY',
    CASE WHEN NEW.status = 'WAITING' THEN hr_correction_turn(NEW.company_id, NEW.employee_id) END, NEW.asked_at)
  ON CONFLICT (id) DO UPDATE SET
    status = EXCLUDED.status, decided_at = EXCLUDED.decided_at, decided_by_id = EXCLUDED.decided_by_id, waiting_as = EXCLUDED.waiting_as, approver_id = NULL, version = r.version + 1
    WHERE r.status <> EXCLUDED.status;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_hr_correction_requests_line ON "hr_correction_requests";
CREATE TRIGGER trg_hr_correction_requests_line
  BEFORE INSERT OR UPDATE OF "status" ON "hr_correction_requests"
  FOR EACH ROW EXECUTE FUNCTION trg_hr_correction_line();
