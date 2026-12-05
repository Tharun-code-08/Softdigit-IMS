-- Platform admins control the AI allowance: a company default for each member, and one-off top-ups for one month.
-- A person's limit is the highest default across their active companies (the platform default stands in for a company
-- without one) plus their top-ups for the current allowance month (India time). Revoked top-ups are kept for the record.
-- Both tables are read and written with system access by the allowance service and the platform admin API only.

-- CreateTable
CREATE TABLE "ai_allowance_company_limits" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "limit_micros" BIGINT NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "ai_allowance_company_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_allowance_grants" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "month_start" TIMESTAMPTZ(6) NOT NULL,
    "extra_micros" BIGINT NOT NULL,
    "note" VARCHAR(200),
    "granted_by_id" UUID,
    "request_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by_id" UUID,
    CONSTRAINT "ai_allowance_grants_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_allowance_company_limits_company_id_key" ON "ai_allowance_company_limits"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_allowance_grants_request_id_key" ON "ai_allowance_grants"("request_id");

-- CreateIndex
CREATE INDEX "ai_allowance_grants_user_id_month_start_idx" ON "ai_allowance_grants"("user_id", "month_start");

-- CreateIndex
CREATE INDEX "ai_allowance_grants_company_id_month_start_idx" ON "ai_allowance_grants"("company_id", "month_start");

-- AddForeignKey
ALTER TABLE "ai_allowance_company_limits" ADD CONSTRAINT "ai_allowance_company_limits_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_allowance_grants" ADD CONSTRAINT "ai_allowance_grants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_allowance_grants" ADD CONSTRAINT "ai_allowance_grants_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_allowance_grants" ADD CONSTRAINT "ai_allowance_grants_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ai_allowance_company_limits" ADD CONSTRAINT "ai_allowance_company_limits_limit_check" CHECK ("limit_micros" >= 0);
ALTER TABLE "ai_allowance_grants" ADD CONSTRAINT "ai_allowance_grants_extra_check" CHECK ("extra_micros" > 0);

ALTER TABLE "ai_allowance_company_limits" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_ai_allowance_company_limits_company ON "ai_allowance_company_limits"
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid);
ALTER TABLE "ai_allowance_company_limits" FORCE ROW LEVEL SECURITY;

ALTER TABLE "ai_allowance_grants" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_ai_allowance_grants_user ON "ai_allowance_grants"
  USING (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM users u WHERE u.id = ai_allowance_grants.user_id))
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true' OR EXISTS (SELECT 1 FROM users u WHERE u.id = ai_allowance_grants.user_id));
ALTER TABLE "ai_allowance_grants" FORCE ROW LEVEL SECURITY;
