-- Support agent-timeout recovery. Additive only: one nullable column on support_conversations.
--
-- idle_notified_at: when the "the agent holding this chat has gone quiet" alert was sent for the current hold; the
-- sweep warns once, and auto-releases the chat back to the queue if the agent is still silent after a second window.

ALTER TABLE "support_conversations" ADD COLUMN "idle_notified_at" TIMESTAMPTZ(6);

-- Rollback: ALTER TABLE support_conversations DROP COLUMN idle_notified_at. Without the column the sweep simply
-- cannot see it, and behaves as before this change (it alerts on the first-response clock only).
