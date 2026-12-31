-- CRM step 5 (#1095): what automations add to a lead's points is kept apart from what the AI counts,
-- so that judging the lead again does not wipe it.
-- Rollback: drop the column.
ALTER TABLE "crm_leads" ADD COLUMN "added_points" INTEGER NOT NULL DEFAULT 0;
