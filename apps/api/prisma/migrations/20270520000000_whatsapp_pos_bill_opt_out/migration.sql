-- Numbers that replied STOP, for walk-in buyers who have no customer record.
ALTER TABLE "whatsapp_document_settings" ADD COLUMN "opted_out_numbers" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
