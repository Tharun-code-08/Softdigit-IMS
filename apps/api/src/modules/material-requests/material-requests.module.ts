import { Module, OnModuleInit } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { ApprovalHandlerRegistry } from '../approvals/services/approval-handler.registry';
import { StockModule } from '../stock/stock.module';
import { MaterialRequestApprovalHandler } from './material-request-approval.handler';
import { MaterialRequestsController } from './material-requests.controller';
import { MaterialRequestsService } from './material-requests.service';

/** B3.3: material requests. */
@Module({
  imports: [PrismaModule, StockModule, AuditModule, ApprovalsModule],
  controllers: [MaterialRequestsController],
  providers: [MaterialRequestsService, MaterialRequestApprovalHandler],
  exports: [MaterialRequestsService],
})
export class MaterialRequestsModule implements OnModuleInit {
  constructor(
    private readonly approvalHandlers: ApprovalHandlerRegistry,
    private readonly approval: MaterialRequestApprovalHandler,
  ) {}

  /** Deciding a request's approval in the inbox moves the request. */
  onModuleInit(): void {
    this.approvalHandlers.register(this.approval);
  }
}
