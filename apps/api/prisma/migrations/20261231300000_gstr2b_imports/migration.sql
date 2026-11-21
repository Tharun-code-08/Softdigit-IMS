-- Accounting roadmap 2, slice 9.4b: GSTR-2B's import sections. IMPG (bills of entry for goods from abroad) and IMPGSEZ
-- (goods from SEZ units) are read as documents and matched to the books' bills of entry by port, number and date.

ALTER TYPE "Gstr2bDocumentType" ADD VALUE IF NOT EXISTS 'BILL_OF_ENTRY';

-- A bill of entry has a supplier's GSTIN only for goods from an SEZ unit.
ALTER TABLE gstr2b_documents ALTER COLUMN supplier_gstin DROP NOT NULL;
ALTER TABLE gstr2b_documents ADD COLUMN IF NOT EXISTS amended BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE gstr2b_documents ADD COLUMN IF NOT EXISTS port_code TEXT;
ALTER TABLE gstr2b_documents ADD COLUMN IF NOT EXISTS bill_of_entry_id UUID;

-- One 2B document per bill of entry, as per bill and supplier return.
CREATE UNIQUE INDEX IF NOT EXISTS "gstr2b_documents_bill_of_entry_id_key" ON gstr2b_documents (bill_of_entry_id);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'gstr2b_documents_bill_of_entry_id_fkey') THEN
    ALTER TABLE gstr2b_documents ADD CONSTRAINT "gstr2b_documents_bill_of_entry_id_fkey"
      FOREIGN KEY (bill_of_entry_id) REFERENCES bills_of_entry (id) ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
