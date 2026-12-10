-- Mail plan 3.2: sending from a workspace's own domain through the platform's mail provider (Amazon SES).
-- Older rows (the TXT-record check for a workspace's own mail server) keep every column null: they are
-- recognised by having no ses_identity, and nothing about how they work changes.

ALTER TABLE "email_sender_domains"
  ADD COLUMN "ses_identity" TEXT,
  ADD COLUMN "dkim_tokens" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "dkim_status" TEXT,
  ADD COLUMN "dkim_hosted_zone" TEXT,
  ADD COLUMN "mail_from_domain" TEXT,
  ADD COLUMN "mail_from_status" TEXT,
  ADD COLUMN "verified_for_sending" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "ses_requested_at" TIMESTAMPTZ(6),
  ADD COLUMN "ses_checked_at" TIMESTAMPTZ(6),
  ADD COLUMN "ses_error" TEXT;

-- One workspace per domain, across all workspaces. The provider's identity belongs to the whole account, so a
-- second workspace claiming the same domain would otherwise share (and could send as) the first one's. Only
-- rows that hold a provider identity are limited: older rows may already share a domain between workspaces.
CREATE UNIQUE INDEX "email_sender_domains_ses_domain_key" ON "email_sender_domains" ("domain") WHERE "ses_identity" IS NOT NULL;
