-- Slice 9.3 review: the invoices made under a letter of undertaking are looked up by lut_id (the LUT list's count,
-- narrowing a LUT, deleting one, and the foreign key's checks), which scanned the whole invoices table.
CREATE INDEX IF NOT EXISTS "invoice_header_lut_id_idx" ON "invoice_header"("lut_id");
