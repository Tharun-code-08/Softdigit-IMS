-- Support feedback and root cause. Additive only: two columns on support_messages, two on support_conversations.
--
-- support_messages.helpful / feedback_note: the customer's 👍/👎 on a bot reply, with an optional note. One rating per
-- message; the owner's route upserts it.
-- support_conversations.bot_was_right / root_cause: what the agent who resolved it judged — whether the bot's answer was
-- right, and what the real cause was. The learning loop reads both; no old row has them, and null keeps meaning "unsaid".

ALTER TABLE "support_messages" ADD COLUMN "helpful" BOOLEAN;
ALTER TABLE "support_messages" ADD COLUMN "feedback_note" VARCHAR(500);
ALTER TABLE "support_conversations" ADD COLUMN "bot_was_right" BOOLEAN;
ALTER TABLE "support_conversations" ADD COLUMN "root_cause" VARCHAR(500);

-- Rollback: ALTER TABLE support_conversations DROP COLUMN bot_was_right, root_cause; ALTER TABLE support_messages DROP
-- COLUMN helpful, feedback_note. Nothing else in the schema or the code depends on these being present.
