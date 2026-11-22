-- Follow-up to accounting roadmap 2, slices 9.4 and 9.4b: a GSTR-2B document remembers that it was matched to a book
-- document, so an amendment in a later 2B counts only its change from it even after that document was voided and the
-- link dropped. A bill of entry cannot be edited: customs' amendments are applied by voiding it and recording it again.

ALTER TABLE gstr2b_documents ADD COLUMN IF NOT EXISTS was_matched BOOLEAN NOT NULL DEFAULT false;

-- Documents linked now were matched. Row-level security is forced on the table, so the backfill runs unscoped for this
-- session and resets it.
SELECT set_config('app.allow_unscoped_access', 'true', false);

UPDATE gstr2b_documents
SET was_matched = true
WHERE NOT was_matched
  AND (supplier_bill_id IS NOT NULL OR supplier_return_id IS NOT NULL OR bill_of_entry_id IS NOT NULL);

SELECT set_config('app.allow_unscoped_access', '', false);
