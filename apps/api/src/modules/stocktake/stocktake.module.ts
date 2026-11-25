import { SerialsModule } from '../serials/serials.module';
import { Module, OnModuleInit } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { StockModule } from '../stock/stock.module';
import { AuditModule } from '../audit/audit.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { ApprovalHandlerRegistry } from '../approvals/services/approval-handler.registry';
import { StocktakeController } from './stocktake.controller';
import { StocktakeService } from './stocktake.service';
import { StocktakeApprovalHandler } from './stocktake-approval.handler';

@Module({
  imports: [PrismaModule, StockModule, AuditModule, ApprovalsModule, SerialsModule],
  controllers: [StocktakeController],
  providers: [StocktakeService, StocktakeApprovalHandler],
  exports: [StocktakeService],
})
export class StocktakeModule implements OnModuleInit {
  constructor(
    private readonly approvalHandlers: ApprovalHandlerRegistry,
    private readonly stocktakeApproval: StocktakeApprovalHandler,
  ) {}

  /** Deciding a stocktake's approval request from the inbox moves the stocktake. */
  onModuleInit(): void {
    this.approvalHandlers.register(this.stocktakeApproval);
  }
}
