-- A second account may use a mobile number once a platform admin approves it.
ALTER TABLE "users" ADD COLUMN "phone_shared" BOOLEAN NOT NULL DEFAULT false;

-- Still one first account per number, and at most one approved second.
DROP INDEX IF EXISTS "users_phone_e164_key";
CREATE UNIQUE INDEX "users_phone_e164_first_key" ON "users"("phone_e164") WHERE NOT "phone_shared";
CREATE UNIQUE INDEX "users_phone_e164_shared_key" ON "users"("phone_e164") WHERE "phone_shared";
CREATE INDEX "users_phone_e164_idx" ON "users"("phone_e164");

CREATE TABLE "phone_share_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "phone_e164" VARCHAR(20) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(6),
    "decided_by" VARCHAR(320),

    CONSTRAINT "phone_share_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "phone_share_requests_status_check" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED'))
);
CREATE UNIQUE INDEX "phone_share_requests_user_id_phone_e164_key" ON "phone_share_requests"("user_id", "phone_e164");
CREATE INDEX "phone_share_requests_status_created_at_idx" ON "phone_share_requests"("status", "created_at");
ALTER TABLE "phone_share_requests" ADD CONSTRAINT "phone_share_requests_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Platform-only table: only explicit system access sees it.
ALTER TABLE "phone_share_requests" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_phone_share_requests_company ON "phone_share_requests"
    USING (current_setting('app.allow_unscoped_access', true) = 'true')
    WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "phone_share_requests" FORCE ROW LEVEL SECURITY;
