-- HR: whether an earning counts for professional tax, and whether it is taxable pay. Empty: as its kind says, so every part that is
-- there is right, and so is one that an older server makes. Writes no rows. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it, only while no run with professional tax has left the draft:
--   ALTER TABLE salary_components DROP COLUMN counts_for_pt, DROP COLUMN taxable;

ALTER TABLE "salary_components" ADD COLUMN IF NOT EXISTS "counts_for_pt" BOOLEAN;
ALTER TABLE "salary_components" ADD COLUMN IF NOT EXISTS "taxable" BOOLEAN;
ALTER TABLE "salary_components" DROP CONSTRAINT IF EXISTS "salary_components_tax_marks_check";
ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_tax_marks_check" CHECK (num_nonnulls("counts_for_pt", "taxable") = 0 OR ("type" = 'EARNING' AND "kind" IS NOT NULL));
