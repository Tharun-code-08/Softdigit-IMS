-- HR: whether the Owner made a choice about professional tax. For a half-year of which a run of the Owner's took something, only such
-- a choice counts. Every choice that is there stays without the mark. Idempotent.
--
-- Rollback: the server before this one runs on this schema. To undo it, only while no run of the Owner's has left the draft:
--   ALTER TABLE hr_pt_choices DROP COLUMN by_owner;

ALTER TABLE "hr_pt_choices" ADD COLUMN IF NOT EXISTS "by_owner" BOOLEAN NOT NULL DEFAULT false;
