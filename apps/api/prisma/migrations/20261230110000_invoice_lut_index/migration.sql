-- Slice 9.3 review: the invoices made under a letter of undertaking are looked up by lut_id (the LUT list's count,
-- narrowing a LUT, deleting one, and the foreign key's checks), which scanned the whole invoices table.
-- invoice_header is written all day, so build without blocking writes.
-- CONCURRENTLY cannot run inside a transaction, so this file holds a single statement.
-- If the build fails it leaves an INVALID index: drop it
-- (DROP INDEX CONCURRENTLY "invoice_header_lut_id_idx") before retrying.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "invoice_header_lut_id_idx" ON "invoice_header"("lut_id");
