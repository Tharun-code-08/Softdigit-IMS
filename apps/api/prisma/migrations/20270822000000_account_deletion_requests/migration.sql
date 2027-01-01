-- Requests to delete an account, from the phone app and the public web page. One new table. Rollback: drop it.
-- No foreign keys on purpose: a request stays after the person's data is erased.

-- CreateTable
CREATE TABLE "account_deletion_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "company_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "scope" VARCHAR(10) NOT NULL,
    "source" VARCHAR(5) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "requested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_at" TIMESTAMPTZ(6) NOT NULL,
    "handled_at" TIMESTAMPTZ(6),
    "handled_by" VARCHAR(320),
    "handled_note" VARCHAR(500),

    CONSTRAINT "account_deletion_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "account_deletion_requests_scope_check" CHECK ("scope" IN ('LOGIN', 'WORKSPACE')),
    CONSTRAINT "account_deletion_requests_source_check" CHECK ("source" IN ('APP', 'WEB')),
    CONSTRAINT "account_deletion_requests_status_check" CHECK ("status" IN ('PENDING', 'CANCELLED', 'COMPLETED', 'REJECTED'))
);

-- CreateIndex
CREATE INDEX "account_deletion_requests_status_due_at_idx" ON "account_deletion_requests"("status", "due_at");

-- CreateIndex
CREATE INDEX "account_deletion_requests_user_id_idx" ON "account_deletion_requests"("user_id");

-- One open request a person.
CREATE UNIQUE INDEX "account_deletion_requests_one_open_key" ON "account_deletion_requests"("user_id") WHERE "status" = 'PENDING';

-- Platform-only table: only explicit system access sees it.
ALTER TABLE "account_deletion_requests" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_account_deletion_requests_company ON "account_deletion_requests"
    USING (current_setting('app.allow_unscoped_access', true) = 'true')
    WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "account_deletion_requests" FORCE ROW LEVEL SECURITY;
