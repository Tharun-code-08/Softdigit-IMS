-- WhatsApp customer documents, slice 3: each send remembers its customer, so a STOP reply
-- to the shop's number can be matched to the customers it was sent to.
ALTER TABLE "document_whatsapp_outbox" ADD COLUMN "customer_id" UUID;

CREATE INDEX "document_whatsapp_outbox_company_id_recipient_idx"
  ON "document_whatsapp_outbox" ("company_id", "recipient");
