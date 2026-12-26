-- HR: whether the Owner made a choice about professional tax while the pay was hidden, or about what a run of the Owner's took. Nobody
-- else reads or changes such a choice. Every choice that is there stays without the mark. Idempotent.
--
-- Rollback: never below this server once a choice has the mark (SELECT count(*) FROM hr_pt_choices WHERE by_owner, with
-- app.allow_unscoped_access set): the older one would show it to others. To undo it, only while none has:
--   ALTER TABLE hr_pt_choices DROP COLUMN by_owner;

ALTER TABLE "hr_pt_choices" ADD COLUMN IF NOT EXISTS "by_owner" BOOLEAN NOT NULL DEFAULT false;
