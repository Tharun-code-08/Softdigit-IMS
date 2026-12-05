-- Platform Control Center, release 4: organisation lifecycle.
--
-- companies.suspended_*: a platform admin's suspension, a full block enforced at sign-in, refresh, workspace switch and
-- on every request. Kept apart from subscription_status, which billing sets by itself and which only makes a workspace
-- read-only. companies.complimentary marks a paid plan an admin granted without payment (excluded from MRR).
-- company_notes: admins' notes on a tenant; system access only, append-only.
--
-- Rollback: DROP TABLE company_notes; ALTER TABLE companies DROP COLUMN suspended_at, DROP COLUMN suspended_reason,
-- DROP COLUMN suspended_by, DROP COLUMN complimentary. Clear any suspension first if the old code must keep users out
-- (the old code ignores these columns, so dropping them lets suspended tenants back in).

ALTER TABLE "companies" ADD COLUMN "suspended_at" TIMESTAMPTZ(6),
ADD COLUMN "suspended_reason" VARCHAR(500),
ADD COLUMN "suspended_by" UUID,
ADD COLUMN "complimentary" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "company_notes" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_notes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "company_notes_company_id_created_at_idx" ON "company_notes"("company_id", "created_at");
ALTER TABLE "company_notes" ADD CONSTRAINT "company_notes_body_check" CHECK (char_length("body") BETWEEN 1 AND 2000);

ALTER TABLE "company_notes" ENABLE ROW LEVEL SECURITY;
CREATE POLICY rls_company_notes_read ON "company_notes" FOR SELECT
  USING (current_setting('app.allow_unscoped_access', true) = 'true');
CREATE POLICY rls_company_notes_insert ON "company_notes" FOR INSERT
  WITH CHECK (current_setting('app.allow_unscoped_access', true) = 'true');
ALTER TABLE "company_notes" FORCE ROW LEVEL SECURITY;
