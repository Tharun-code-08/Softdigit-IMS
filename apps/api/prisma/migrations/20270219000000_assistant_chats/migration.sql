-- Assistant v2, phase 1: chats saved on the server.
-- An in-app chat is a conversation under the person's IN_APP channel link, with a title. Messages get real columns
-- for what they are and how their turn ended, plus the app's key for each question so a retry never asks twice.
-- Additive only: WhatsApp rows keep NULL in every new column. Both tables already have forced RLS
-- (conversations by company, messages through their conversation).

CREATE TYPE "AssistantMessageKind" AS ENUM ('TEXT', 'ATTACHMENT', 'DECISION');

CREATE TYPE "AssistantOutcome" AS ENUM ('PENDING', 'COMPLETE', 'BLOCKED', 'FAILED', 'STOPPED');

ALTER TABLE "conversations" ADD COLUMN "deleted_at" TIMESTAMPTZ(6),
ADD COLUMN "title" VARCHAR(80);

ALTER TABLE "messages" ADD COLUMN "client_key" UUID,
ADD COLUMN "kind" "AssistantMessageKind",
ADD COLUMN "outcome" "AssistantOutcome",
ADD COLUMN "turn_id" UUID;

-- The chat list: a person's chats, newest first, paged by (last_message_at, id).
CREATE INDEX "conversations_user_channel_link_id_deleted_at_last_message__idx" ON "conversations"("user_channel_link_id", "deleted_at", "last_message_at" DESC, "id");

-- One question per key in a chat. NULLs (WhatsApp) never collide.
CREATE UNIQUE INDEX "messages_conversation_id_client_key_key" ON "messages"("conversation_id", "client_key");
