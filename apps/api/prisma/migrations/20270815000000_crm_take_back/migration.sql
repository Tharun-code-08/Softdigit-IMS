-- CRM step 5 (#1095): what automations add to a lead's points is kept apart from what the AI counts,
-- so that judging the lead again does not wipe it. changed_at is set when a person moves or ticks off a follow-up,
-- so that taking back what an automation did leaves their work alone.
-- Rollback: drop both columns.
ALTER TABLE "crm_leads" ADD COLUMN "added_points" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "crm_activities" ADD COLUMN "changed_at" TIMESTAMPTZ(6);
