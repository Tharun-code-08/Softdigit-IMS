-- Control Center release 9: one read marker per support conversation, shared by the web and mobile apps, so a reply
-- read on one device is not shown as new on the other.
-- Existing conversations start as read up to their last message, so customers are not shown old replies as new.
--
-- Rollback (the previous build does not read the column):
--   ALTER TABLE "support_conversations" DROP COLUMN "customer_read_at";

ALTER TABLE "support_conversations" ADD COLUMN "customer_read_at" TIMESTAMPTZ(6);

UPDATE "support_conversations" SET "customer_read_at" = "last_message_at";
