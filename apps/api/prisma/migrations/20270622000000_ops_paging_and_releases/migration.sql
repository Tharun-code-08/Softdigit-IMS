-- Control Center release 12 (never miss a problem).

-- A critical alert pages the on-call contacts again until someone acknowledges it.
ALTER TABLE "platform_ops_alerts" ADD COLUMN "last_paged_at" TIMESTAMPTZ(6);
ALTER TABLE "platform_ops_alerts" ADD COLUMN "page_count" INTEGER NOT NULL DEFAULT 0;

-- Each release the API has run (recorded when it starts) and any an admin adds by hand.
CREATE TABLE "platform_releases" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "version" VARCHAR(80) NOT NULL,
  "commit_sha" VARCHAR(40) NOT NULL DEFAULT '',
  "first_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "source" VARCHAR(20) NOT NULL,
  "notes" VARCHAR(1000),
  "recorded_by_email" VARCHAR(254),
  CONSTRAINT "platform_releases_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_releases_source_check" CHECK ("source" IN ('boot', 'admin'))
);
CREATE UNIQUE INDEX "platform_releases_version_commit_sha_key" ON "platform_releases"("version", "commit_sha");
CREATE INDEX "platform_releases_first_seen_at_idx" ON "platform_releases"("first_seen_at");

-- Platform data: system access only.
ALTER TABLE "platform_releases" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_platform_releases_system ON "platform_releases" FOR ALL
  USING (current_setting('app.allow_unscoped_access', true) = 'true')
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "platform_releases" FORCE ROW LEVEL SECURITY;
