import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { StorageModule } from '../../common/storage/storage.module';
import { BillingModule } from '../billing/billing.module';
import { OpeningBalancesModule } from '../opening-balances/opening-balances.module';
import { AccountingPostingModule } from '../accounting/posting/accounting-posting.module';
import { StockModule } from '../stock/stock.module';
import { DataImportController } from './data-import.controller';
import { DataImportProcessor, DataImportScheduler } from './data-import.processor';
import { DataImportService, IMPORT_QUEUE } from './data-import.service';
import { ImportCommitService } from './import-commit.service';
import { ImportContextService } from './import-context.service';
import { ImportQuotaService } from './import-quota.service';
import { ImportRollbackService } from './import-rollback.service';
import { ImportValidationService } from './import-validation.service';

@Module({
  imports: [BullModule.registerQueue({ name: IMPORT_QUEUE }), StockModule, AccountingPostingModule, OpeningBalancesModule, BillingModule, TenantConfigModule, StorageModule],
  controllers: [DataImportController],
  providers: [
    DataImportService,
    ImportQuotaService,
    ImportContextService,
    ImportValidationService,
    ImportCommitService,
    ImportRollbackService,
    DataImportProcessor,
    DataImportScheduler,
  ],
  exports: [DataImportService, ImportQuotaService, ImportRollbackService],
})
export class DataImportModule {}
