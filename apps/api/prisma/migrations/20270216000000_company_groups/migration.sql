-- Accounting roadmap 2, slice 10.2a: company groups for consolidated reports. A parent company owns one group and
-- lists its companies, itself included; a company is in at most one group. Both tables belong to the parent company
-- (company_id), so only the parent sees its group. Additive only.

CREATE TABLE IF NOT EXISTS "company_groups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "company_groups_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_groups_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "company_groups_company_id_key" ON "company_groups"("company_id");

CREATE TABLE IF NOT EXISTS "company_group_members" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "member_company_id" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "added_by" UUID,
    CONSTRAINT "company_group_members_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_group_members_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "company_group_members_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "company_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "company_group_members_member_company_id_fkey" FOREIGN KEY ("member_company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- One group per company, whoever owns it.
CREATE UNIQUE INDEX IF NOT EXISTS "company_group_members_member_company_id_key" ON "company_group_members"("member_company_id");
CREATE INDEX IF NOT EXISTS "company_group_members_group_id_idx" ON "company_group_members"("group_id");

DO $$
DECLARE
  unscoped constant text := 'current_setting(''app.allow_unscoped_access'', true) = ''true''';
  company constant text := '(NULLIF(current_setting(''app.current_company_id'', true), ''''))::uuid';
  cond text := format('(%s OR company_id = %s)', unscoped, company);
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['company_groups', 'company_group_members'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'rls_' || t || '_company', t);
    EXECUTE format('CREATE POLICY %I ON %I USING %s WITH CHECK %s', 'rls_' || t || '_company', t, cond, cond);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
