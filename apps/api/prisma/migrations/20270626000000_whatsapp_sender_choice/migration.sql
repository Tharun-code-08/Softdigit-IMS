-- A platform administrator can choose the WhatsApp account a workspace's documents go from, and each send
-- keeps the number it went from. New nullable columns on tables that already have row-level security.
--
-- Rollback:
--   ALTER TABLE "whatsapp_document_settings" DROP COLUMN "sender_phone_number_id";
--   ALTER TABLE "document_whatsapp_outbox" DROP COLUMN "sender_phone_number_id";

ALTER TABLE "whatsapp_document_settings" ADD COLUMN IF NOT EXISTS "sender_phone_number_id" TEXT;
ALTER TABLE "document_whatsapp_outbox" ADD COLUMN IF NOT EXISTS "sender_phone_number_id" TEXT;
