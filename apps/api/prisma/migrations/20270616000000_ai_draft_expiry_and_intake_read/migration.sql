-- A list draft made from a photo that nobody approves expires (default 48 hours), and the WhatsApp document menu can
-- send a photo to the assistant's list reading instead of the document engine.

ALTER TABLE "agent_tasks" ADD COLUMN "expires_at" TIMESTAMPTZ(6);
CREATE INDEX "agent_tasks_status_expires_at_idx" ON "agent_tasks"("status", "expires_at");

ALTER TABLE "whatsapp_intake_sessions" ADD COLUMN "pending_read_action" VARCHAR(16);
