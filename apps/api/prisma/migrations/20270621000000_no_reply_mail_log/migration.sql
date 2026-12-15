-- No-reply mail in the Control Center: every email sent from the platform address can be listed with who it
-- came from, where replies go and which template it was. Additive only: old code ignores the new columns, and
-- rows written before this release keep them null.

-- Who the message said it was from and where replies went, as it was sent.
ALTER TABLE "system_email_messages"
  ADD COLUMN "from_email" TEXT,
  ADD COLUMN "from_name" TEXT,
  ADD COLUMN "reply_to" TEXT,
  -- Which mail it was (password-reset-otp, user-invite, dunning, ...): decides whether its text may be kept.
  ADD COLUMN "template" VARCHAR(80);

ALTER TABLE "document_email_outbox"
  ADD COLUMN "from_email" TEXT,
  ADD COLUMN "from_name" TEXT,
  ADD COLUMN "reply_to" TEXT;

-- One person's mail, newest first, matched without regard to case. Expression indexes cannot be described in
-- schema.prisma, so they live only here (Prisma's schema diff leaves them alone).
CREATE INDEX "system_email_messages_recipient_lower_created_at_idx"
  ON "system_email_messages" (lower("recipient"), "created_at" DESC);
CREATE INDEX "document_email_outbox_recipient_lower_created_at_idx"
  ON "document_email_outbox" (lower("recipient"), "created_at" DESC);

-- The workspace mail that went from the platform address (sender_mode = 'relay'), newest first.
CREATE INDEX "document_email_outbox_sender_mode_created_at_idx"
  ON "document_email_outbox" ("sender_mode", "created_at" DESC);
