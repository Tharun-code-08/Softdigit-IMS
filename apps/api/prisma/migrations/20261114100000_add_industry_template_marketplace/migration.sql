CREATE TABLE "industry_templates" (
  "id" UUID NOT NULL,
  "owner_company_id" UUID,
  "template_key" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "industry" TEXT NOT NULL,
  "visibility" TEXT NOT NULL DEFAULT 'GLOBAL',
  "duplicated_from_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "industry_templates_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "template_versions" (
  "id" UUID NOT NULL,
  "template_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "package" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "published_at" TIMESTAMPTZ(6),
  CONSTRAINT "template_versions_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "template_installations" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "template_id" UUID NOT NULL,
  "version_id" UUID NOT NULL,
  "installed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "installed_by" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT_APPLIED',
  CONSTRAINT "template_installations_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "template_update_history" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "installation_id" UUID NOT NULL,
  "from_version_id" UUID,
  "to_version_id" UUID NOT NULL,
  "accepted_paths" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "template_update_history_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "industry_templates_owner_key" ON "industry_templates"("owner_company_id", "template_key");
CREATE INDEX "industry_templates_visibility_key_idx" ON "industry_templates"("visibility", "template_key");
CREATE UNIQUE INDEX "template_versions_template_version_key" ON "template_versions"("template_id", "version");
CREATE INDEX "template_versions_status_idx" ON "template_versions"("template_id", "status", "version");
CREATE UNIQUE INDEX "template_installations_company_template_key" ON "template_installations"("company_id", "template_id");
CREATE INDEX "template_installations_company_time_idx" ON "template_installations"("company_id", "installed_at");
CREATE INDEX "template_update_history_company_time_idx" ON "template_update_history"("company_id", "created_at");
ALTER TABLE "industry_templates" ADD CONSTRAINT "industry_templates_owner_company_id_fkey" FOREIGN KEY ("owner_company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "industry_templates" ADD CONSTRAINT "industry_templates_duplicate_fkey" FOREIGN KEY ("duplicated_from_id") REFERENCES "industry_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "template_versions" ADD CONSTRAINT "template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "industry_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "template_installations" ADD CONSTRAINT "template_installations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "template_installations" ADD CONSTRAINT "template_installations_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "industry_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "template_installations" ADD CONSTRAINT "template_installations_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "template_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "template_update_history" ADD CONSTRAINT "template_update_history_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "template_update_history" ADD CONSTRAINT "template_update_history_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "template_installations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "template_update_history" ADD CONSTRAINT "template_update_history_from_version_id_fkey" FOREIGN KEY ("from_version_id") REFERENCES "template_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "template_update_history" ADD CONSTRAINT "template_update_history_to_version_id_fkey" FOREIGN KEY ("to_version_id") REFERENCES "template_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "industry_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "industry_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_industry_templates_company ON "industry_templates" USING (current_setting('app.allow_unscoped_access', true) = 'true' OR visibility = 'GLOBAL' OR owner_company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid) WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR owner_company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "template_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "template_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_template_versions_company ON "template_versions" USING (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM industry_templates t WHERE t.id = template_id AND (t.visibility = 'GLOBAL' OR t.owner_company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid))) WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM industry_templates t WHERE t.id = template_id AND t.owner_company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid));
ALTER TABLE "template_installations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "template_installations" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_template_installations_company ON "template_installations" USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid) WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "template_update_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "template_update_history" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_template_update_history_company ON "template_update_history" USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid) WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
