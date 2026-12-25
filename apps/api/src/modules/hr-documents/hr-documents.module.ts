import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { ClamavScannerService } from '../../common/scanning/clamav-scanner.service';
import { StorageModule } from '../../common/storage/storage.module';
import { WorkflowEngineModule } from '../../common/workflow-engine/workflow-engine.module';
import { DOCUMENT_CLEANUP_QUEUE, DocumentCleanupProcessor, DocumentCleanupScheduler } from './document-cleanup.jobs';
import { DocumentCleanupService } from './document-cleanup.service';
import { HrDocumentsController } from './hr-documents.controller';
import { HrDocumentsService } from './hr-documents.service';

/** Documents of employees, such as a contract or an ID proof. */
@Module({
  imports: [HrOfficeModule, WorkflowEngineModule, StorageModule, BullModule.registerQueue({ name: DOCUMENT_CLEANUP_QUEUE })],
  controllers: [HrDocumentsController],
  providers: [HrDocumentsService, ClamavScannerService, DocumentCleanupService, DocumentCleanupScheduler, DocumentCleanupProcessor],
})
export class HrDocumentsModule {}
