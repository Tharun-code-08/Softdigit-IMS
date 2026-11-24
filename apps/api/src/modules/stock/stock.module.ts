import { Module, OnModuleInit } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../prisma/prisma.module';
import { DocumentSeriesModule } from '../document-series/document-series.module';
import { EventPlatformModule } from '../../common/event-platform/event-platform.module';
import { CostingService } from './costing.service';
import { DocumentNumberService } from './document-number.service';
import { InventoryLotService } from './inventory-lot.service';
import { InventoryLotsController } from './inventory-lots.controller';
import { StockService } from './stock.service';
import { StockReservationsService } from './stock-reservations.service';
import { StockValuationService } from './stock-valuation.service';
import { ExpiryScanScheduler } from './expiry-scan.scheduler';
import { ExpiryScanProcessor } from './expiry-scan.processor';
import { EXPIRY_SCAN_QUEUE } from './expiry-scan.constants';
import { InventoryHealthController } from './inventory-health.controller';
import { ExceptionEngineService } from './exception-engine/exception-engine.service';
import { HealthScoreService } from './exception-engine/health-score.service';
import { ExpiryRule } from './exception-engine/rules/expiry.rule';
import { LowStockRule } from './exception-engine/rules/low-stock.rule';
import { TransferRule } from './exception-engine/rules/transfer.rule';
import { BlockedLotRule } from './exception-engine/rules/blocked-lot.rule';
import { IntegrityRule } from './exception-engine/rules/integrity.rule';
import { AccountingPostingModule } from '../accounting/posting/accounting-posting.module';
import { StockRepostService } from './stock-repost.service';
import { STOCK_REPOST_QUEUE, StockRepostProcessor, StockRepostScheduler } from './stock-repost.jobs';
import { StockRepostsController } from './stock-reposts.controller';

@Module({
  imports: [
    PrismaModule,
    DocumentSeriesModule,
    EventPlatformModule,
    BullModule.registerQueue({ name: EXPIRY_SCAN_QUEUE }),
    BullModule.registerQueue({ name: STOCK_REPOST_QUEUE }),
    // Stock documents post their ledger vouchers through it (re-exported for the document modules).
    AccountingPostingModule,
  ],
  controllers: [InventoryLotsController, InventoryHealthController, StockRepostsController],
  providers: [
    StockService,
    StockValuationService,
    StockReservationsService,
    StockRepostService,
    StockRepostScheduler,
    StockRepostProcessor,
    CostingService,
    DocumentNumberService,
    InventoryLotService,
    ExpiryScanScheduler,
    ExpiryScanProcessor,
    ExceptionEngineService,
    HealthScoreService,
    ExpiryRule,
    LowStockRule,
    TransferRule,
    BlockedLotRule,
    IntegrityRule,
  ],
  exports: [
    StockService,
    StockValuationService,
    StockReservationsService,
    CostingService,
    DocumentNumberService,
    InventoryLotService,
    ExceptionEngineService,
    HealthScoreService,
    AccountingPostingModule,
  ],
})
export class StockModule implements OnModuleInit {
  constructor(
    private readonly exceptionEngine: ExceptionEngineService,
    private readonly expiryRule: ExpiryRule,
    private readonly lowStockRule: LowStockRule,
    private readonly transferRule: TransferRule,
    private readonly blockedLotRule: BlockedLotRule,
    private readonly integrityRule: IntegrityRule,
  ) {
    console.log('[✓ StockModule] Constructed with exception engine and 5 rules');
  }

  onModuleInit() {
    console.log('[✓ StockModule.onModuleInit] Registering 5 exception rules...');
    this.exceptionEngine.registerRule(this.expiryRule);
    this.exceptionEngine.registerRule(this.lowStockRule);
    this.exceptionEngine.registerRule(this.transferRule);
    this.exceptionEngine.registerRule(this.blockedLotRule);
    this.exceptionEngine.registerRule(this.integrityRule);
    console.log('[✓ StockModule] All rules registered');
  }
}
