import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ClamavScannerService } from '../../common/scanning/clamav-scanner.service';
import { StorageModule } from '../../common/storage/storage.module';
import { BillingModule } from '../billing/billing.module';
import { CrmModule } from '../crm/crm.module';
import { COMMENT_CLEANUP_QUEUE, RecordCommentCleanupProcessor, RecordCommentCleanupScheduler } from './cleanup.jobs';
import { RecordCommentCleanupService } from './cleanup.service';
import { RecordAccess } from './record-access';
import { CommentMentions } from './mentions.service';
import {
  DamagedStockCommentsController,
  DealCommentsController,
  TicketCommentsController,
  DeliveryNoteCommentsController,
  GoodsIssueCommentsController,
  GoodsReceiptCommentsController,
  LeadCommentsController,
  MaterialRequestCommentsController,
  ProductCommentsController,
  PurchaseOrderCommentsController,
  SalesOrderCommentsController,
  SalesQuotationCommentsController,
  StockTransferCommentsController,
  StocktakeCommentsController,
  SupplierBillCommentsController,
  SupplierReturnCommentsController,
} from './record-comments.controller';
import { RecordCommentsService } from './record-comments.service';

/** Internal comments and files on records. */
@Module({
  imports: [BillingModule, CrmModule, StorageModule, BullModule.registerQueue({ name: COMMENT_CLEANUP_QUEUE })],
  controllers: [
    MaterialRequestCommentsController,
    PurchaseOrderCommentsController,
    GoodsReceiptCommentsController,
    ProductCommentsController,
    GoodsIssueCommentsController,
    SupplierReturnCommentsController,
    StockTransferCommentsController,
    StocktakeCommentsController,
    SalesQuotationCommentsController,
    SalesOrderCommentsController,
    DeliveryNoteCommentsController,
    LeadCommentsController,
    DealCommentsController,
    TicketCommentsController,
    SupplierBillCommentsController,
    DamagedStockCommentsController,
  ],
  providers: [
    RecordCommentsService,
    RecordAccess,
    CommentMentions,
    ClamavScannerService,
    RecordCommentCleanupService,
    RecordCommentCleanupScheduler,
    RecordCommentCleanupProcessor,
  ],
})
export class RecordCommentsModule {}
