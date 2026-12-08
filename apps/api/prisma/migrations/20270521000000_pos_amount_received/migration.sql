-- POS: the amount the buyer handed over, for the change on the bill sent on WhatsApp.
ALTER TABLE "invoice_header" ADD COLUMN "pos_amount_received" DECIMAL(14,2);
