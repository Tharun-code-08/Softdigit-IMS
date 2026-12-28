import { Module } from '@nestjs/common';
import { ClamavScannerService } from '../../common/scanning/clamav-scanner.service';
import { StorageModule } from '../../common/storage/storage.module';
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
  imports: [StorageModule],
  controllers: [
    MaterialRequestCommentsController,
    PurchaseOrderCommentsController,
    GoodsReceiptCommentsController,
    ProductCommentsController,
  ],
  providers: [RecordCommentsService, RecordAccess, ClamavScannerService],
})
export class RecordCommentsModule {}
