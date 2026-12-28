import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ClamavScannerService } from '../../common/scanning/clamav-scanner.service';
import { StorageModule } from '../../common/storage/storage.module';
import { COMMENT_CLEANUP_QUEUE, RecordCommentCleanupProcessor, RecordCommentCleanupScheduler } from './cleanup.jobs';
import { RecordCommentCleanupService } from './cleanup.service';
import { RecordAccess } from './record-access';
import {
  GoodsReceiptCommentsController,
  MaterialRequestCommentsController,
  ProductCommentsController,
  PurchaseOrderCommentsController,
} from './record-comments.controller';
import { RecordCommentsService } from './record-comments.service';

/** Internal comments and files on records. */
@Module({
  imports: [StorageModule, BullModule.registerQueue({ name: COMMENT_CLEANUP_QUEUE })],
  controllers: [
    MaterialRequestCommentsController,
    PurchaseOrderCommentsController,
    GoodsReceiptCommentsController,
    ProductCommentsController,
  ],
  providers: [
    RecordCommentsService,
    RecordAccess,
    ClamavScannerService,
    RecordCommentCleanupService,
    RecordCommentCleanupScheduler,
    RecordCommentCleanupProcessor,
  ],
})
export class RecordCommentsModule {}
