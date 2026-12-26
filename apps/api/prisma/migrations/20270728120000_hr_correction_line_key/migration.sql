-- HR: a request for a correction points to its line in hr_requests, which has the same id. After the lines are there. Idempotent.
--
-- Going back: the key can stay, because the trigger of hr_request_path writes the line for an older server.

ALTER TABLE "hr_correction_requests" DROP CONSTRAINT IF EXISTS "hr_correction_requests_id_fkey";
ALTER TABLE "hr_correction_requests" ADD CONSTRAINT "hr_correction_requests_id_fkey" FOREIGN KEY ("id") REFERENCES "hr_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
