-- CRM round 2, step 1C (#1171): comments and files on deals, a name in a comment, tasks, and several people on a deal.
-- Additive. Rollback: older code does not know comments on deals, and the notices of a task or a mention. Take both out first:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM record_comments WHERE record_type = 'DEAL';
--   DELETE FROM notifications WHERE type IN ('CRM_MENTION', 'CRM_TASK');
ALTER TYPE "CommentedRecordType" ADD VALUE IF NOT EXISTS 'DEAL';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'CRM_MENTION';
ALTER TYPE "AlertType" ADD VALUE IF NOT EXISTS 'CRM_TASK';

CREATE TYPE "CrmTaskRepeat" AS ENUM ('NONE', 'DAILY', 'WEEKLY', 'MONTHLY');
CREATE TYPE "CrmDealRole" AS ENUM ('DECIDES', 'PAYS', 'USES', 'OTHER');

CREATE TABLE "crm_tasks" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "shop_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "repeat" "CrmTaskRepeat" NOT NULL DEFAULT 'NONE',
    "repeat_day" INTEGER,
    "assignee_id" UUID,
    "created_by_id" UUID,
    "done_at" TIMESTAMPTZ(6),
    "done_by_id" UUID,
    "reminded_at" TIMESTAMPTZ(6),
    "previous_id" UUID,
    "lead_id" UUID,
    "deal_id" UUID,
    "contact_id" UUID,
    "organisation_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "crm_tasks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "crm_tasks_one_record" CHECK (num_nonnulls("lead_id", "deal_id", "contact_id", "organisation_id") <= 1)
);
CREATE TABLE "crm_deal_contacts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "deal_id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "role" "CrmDealRole" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "crm_deal_contacts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "crm_tasks_previous_id_key" ON "crm_tasks"("previous_id");
CREATE INDEX "crm_tasks_company_id_assignee_id_done_at_due_at_idx" ON "crm_tasks"("company_id", "assignee_id", "done_at", "due_at");
CREATE INDEX "crm_tasks_company_id_shop_id_due_at_idx" ON "crm_tasks"("company_id", "shop_id", "due_at");
CREATE INDEX "crm_tasks_lead_id_idx" ON "crm_tasks"("lead_id");
CREATE INDEX "crm_tasks_deal_id_idx" ON "crm_tasks"("deal_id");
CREATE INDEX "crm_tasks_contact_id_idx" ON "crm_tasks"("contact_id");
CREATE INDEX "crm_tasks_organisation_id_idx" ON "crm_tasks"("organisation_id");
CREATE UNIQUE INDEX "crm_deal_contacts_deal_id_contact_id_key" ON "crm_deal_contacts"("deal_id", "contact_id");
CREATE INDEX "crm_deal_contacts_company_id_idx" ON "crm_deal_contacts"("company_id");
CREATE INDEX "crm_deal_contacts_contact_id_idx" ON "crm_deal_contacts"("contact_id");

ALTER TABLE "crm_tasks" ADD CONSTRAINT "crm_tasks_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_tasks" ADD CONSTRAINT "crm_tasks_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "shops"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_tasks" ADD CONSTRAINT "crm_tasks_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_tasks" ADD CONSTRAINT "crm_tasks_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_tasks" ADD CONSTRAINT "crm_tasks_previous_id_fkey" FOREIGN KEY ("previous_id") REFERENCES "crm_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "crm_tasks" ADD CONSTRAINT "crm_tasks_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "crm_leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_tasks" ADD CONSTRAINT "crm_tasks_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "crm_deals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_tasks" ADD CONSTRAINT "crm_tasks_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_tasks" ADD CONSTRAINT "crm_tasks_organisation_id_fkey" FOREIGN KEY ("organisation_id") REFERENCES "crm_organisations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_deal_contacts" ADD CONSTRAINT "crm_deal_contacts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_deal_contacts" ADD CONSTRAINT "crm_deal_contacts_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "crm_deals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "crm_deal_contacts" ADD CONSTRAINT "crm_deal_contacts_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "crm_contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE
  t text;
  cond constant text := '(current_setting(''app.allow_unscoped_access'', true) = ''true'' OR company_id = (NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid)';
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_tasks', 'crm_deal_contacts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_%s_company ON %I', t, t);
    EXECUTE format('CREATE POLICY rls_%s_company ON %I USING %s WITH CHECK %s', t, t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
