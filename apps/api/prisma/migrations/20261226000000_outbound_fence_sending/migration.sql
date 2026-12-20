-- PR9.1 (release hardening): delivery-ambiguity state machine + fence tokens.
--
-- 1. SENDING: outbound rows enter SENDING BEFORE contacting Meta. A worker
--    crash after Meta accepted the message leaves SENDING — abandoned
--    SENDING rows are reconciled to DELIVERY_UNKNOWN, never blind-resent.
-- 2. processing_fence: a fencing TOKEN minted per claim, independent of the
--    lease clock. Lease expiry alone revokes commit rights; a fence survives
--    only while its lease is unexpired. Renewals and commits CAS on
--    (fence == own AND leaseUntil > now) — so an expired worker cannot renew
--    or commit even when no replacement worker has claimed the message.

ALTER TYPE "ChatMessageStatus" ADD VALUE IF NOT EXISTS 'SENDING';
ALTER TABLE "messages" ADD COLUMN "processing_fence" TEXT;
CREATE INDEX "messages_delivery_status_idx" ON "messages" ("status", "wa_message_id");
