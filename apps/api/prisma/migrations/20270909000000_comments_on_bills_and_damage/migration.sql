-- Comments and files on supplier bills and on damage reports.
-- Additive. Rollback: older code does not know comments on these two. Copy away the files that are still needed, then take them out first:
--   SELECT set_config('app.allow_unscoped_access', 'true', false);
--   DELETE FROM record_comments WHERE record_type IN ('SUPPLIER_BILL', 'DAMAGED_STOCK');
ALTER TYPE "CommentedRecordType" ADD VALUE IF NOT EXISTS 'SUPPLIER_BILL';
ALTER TYPE "CommentedRecordType" ADD VALUE IF NOT EXISTS 'DAMAGED_STOCK';
