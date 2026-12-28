-- Comments on the other stock, return and sales documents.
ALTER TYPE "CommentedRecordType" ADD VALUE 'GOODS_ISSUE';
ALTER TYPE "CommentedRecordType" ADD VALUE 'SUPPLIER_RETURN';
ALTER TYPE "CommentedRecordType" ADD VALUE 'STOCK_TRANSFER';
ALTER TYPE "CommentedRecordType" ADD VALUE 'STOCKTAKE';
ALTER TYPE "CommentedRecordType" ADD VALUE 'SALES_QUOTATION';
ALTER TYPE "CommentedRecordType" ADD VALUE 'SALES_ORDER';
ALTER TYPE "CommentedRecordType" ADD VALUE 'DELIVERY_NOTE';
