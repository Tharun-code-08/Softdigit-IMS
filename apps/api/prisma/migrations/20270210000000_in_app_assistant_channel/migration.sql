-- The web app's Ask AI panel drafts actions for approval like WhatsApp does. Its drafts
-- (agent_tasks) hang off a conversation, which hangs off a channel link, so the panel gets
-- its own channel. Every query that sends WhatsApp messages or lists devices already
-- filters on channel = 'WHATSAPP', so in-app links never receive WhatsApp messages.
-- Backup: none needed (adds an enum value only). Rollback: not needed; unused values are harmless.
ALTER TYPE "ChatChannel" ADD VALUE IF NOT EXISTS 'IN_APP';
