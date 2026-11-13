-- E11: tenant-scoped, immutable visual form definitions and versions.
CREATE TABLE "form_definitions" (
  "id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "module_key" TEXT NOT NULL,
  "form_key" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "latest_version" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "form_definitions_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "form_versions" (
  "id" UUID NOT NULL,
  "definition_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
  "schema" JSONB NOT NULL,
  "published_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "form_versions_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "form_sections" (
  "id" UUID NOT NULL,
  "version_id" UUID NOT NULL,
  "section_key" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "layout" TEXT NOT NULL DEFAULT 'section',
  CONSTRAINT "form_sections_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "form_fields" (
  "id" UUID NOT NULL,
  "section_id" UUID NOT NULL,
  "field_key" TEXT NOT NULL,
  "width" INTEGER NOT NULL DEFAULT 12,
  "required" BOOLEAN NOT NULL DEFAULT false,
  "read_only" BOOLEAN NOT NULL DEFAULT false,
  "default_value" JSONB,
  "validation" JSONB,
  "visibility" JSONB,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "form_fields_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "form_rules" (
  "id" UUID NOT NULL,
  "version_id" UUID NOT NULL,
  "rule_key" TEXT NOT NULL,
  "condition" JSONB NOT NULL,
  "effect" JSONB NOT NULL,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "form_rules_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "form_definitions_company_module_form_key" ON "form_definitions"("company_id", "module_key", "form_key");
CREATE INDEX "form_definitions_company_module_idx" ON "form_definitions"("company_id", "module_key");
CREATE UNIQUE INDEX "form_versions_definition_version_key" ON "form_versions"("definition_id", "version");
CREATE INDEX "form_versions_definition_status_version_idx" ON "form_versions"("definition_id", "status", "version");
CREATE UNIQUE INDEX "form_sections_version_key" ON "form_sections"("version_id", "section_key");
CREATE INDEX "form_sections_version_order_idx" ON "form_sections"("version_id", "sort_order");
CREATE UNIQUE INDEX "form_fields_section_key" ON "form_fields"("section_id", "field_key");
CREATE INDEX "form_fields_section_order_idx" ON "form_fields"("section_id", "sort_order");
CREATE UNIQUE INDEX "form_rules_version_key" ON "form_rules"("version_id", "rule_key");
CREATE INDEX "form_rules_version_order_idx" ON "form_rules"("version_id", "sort_order");
ALTER TABLE "form_definitions" ADD CONSTRAINT "form_definitions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_versions" ADD CONSTRAINT "form_versions_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "form_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_sections" ADD CONSTRAINT "form_sections_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "form_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_fields" ADD CONSTRAINT "form_fields_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "form_sections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_rules" ADD CONSTRAINT "form_rules_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "form_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "form_definitions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "form_definitions" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_form_definitions_company ON "form_definitions" USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid) WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid);
ALTER TABLE "form_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "form_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_form_versions_company ON "form_versions" USING (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM form_definitions d WHERE d.id = definition_id AND d.company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)) WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM form_definitions d WHERE d.id = definition_id AND d.company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid));
ALTER TABLE "form_sections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "form_sections" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_form_sections_company ON "form_sections" USING (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM form_versions v JOIN form_definitions d ON d.id = v.definition_id WHERE v.id = version_id AND d.company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)) WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM form_versions v JOIN form_definitions d ON d.id = v.definition_id WHERE v.id = version_id AND d.company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid));
ALTER TABLE "form_fields" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "form_fields" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_form_fields_company ON "form_fields" USING (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM form_sections s JOIN form_versions v ON v.id = s.version_id JOIN form_definitions d ON d.id = v.definition_id WHERE s.id = section_id AND d.company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)) WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM form_sections s JOIN form_versions v ON v.id = s.version_id JOIN form_definitions d ON d.id = v.definition_id WHERE s.id = section_id AND d.company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid));
ALTER TABLE "form_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "form_rules" FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_form_rules_company ON "form_rules" USING (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM form_versions v JOIN form_definitions d ON d.id = v.definition_id WHERE v.id = version_id AND d.company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid)) WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM form_versions v JOIN form_definitions d ON d.id = v.definition_id WHERE v.id = version_id AND d.company_id = (NULLIF(current_setting('app.current_company_id', true), ''))::uuid));
