-- HR: whether an earning is reduced for unpaid days. Every part that is there is. Alone, as each of the next two: a migration
-- that holds two tables of the pay can wait for somebody who reads both in another order, and they for it. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it, only while no run has the method FULL:
--   ALTER TABLE salary_components DROP COLUMN reduced_for_unpaid;

ALTER TABLE "salary_components" ADD COLUMN IF NOT EXISTS "reduced_for_unpaid" BOOLEAN NOT NULL DEFAULT true;
-- A deduction is never reduced by days, so only an earning has the choice.
ALTER TABLE "salary_components" DROP CONSTRAINT IF EXISTS "salary_components_reduced_check";
ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_reduced_check" CHECK ("reduced_for_unpaid" OR ("type" = 'EARNING' AND "kind" IS NOT NULL));
