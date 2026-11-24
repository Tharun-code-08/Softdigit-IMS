import { BullModule } from '@nestjs/bullmq';
import { Module, OnModuleInit } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { ApprovalHandlerRegistry } from '../approvals/services/approval-handler.registry';
import { StockModule } from '../stock/stock.module';
import { PurchaseOrdersModule } from '../purchase-orders/purchase-orders.module';
import { RfqsModule } from '../rfqs/rfqs.module';
import { StockTransfersModule } from '../stock-transfers/stock-transfers.module';
import { MaterialRequestApprovalHandler } from './material-request-approval.handler';
import { MATERIAL_REQUEST_REORDER_QUEUE, MaterialRequestReorderProcessor, MaterialRequestReorderScheduler } from './material-request-reorder.jobs';
import { MaterialRequestReorderService } from './material-request-reorder.service';
import { MaterialRequestsController } from './material-requests.controller';
import { MaterialRequestsService } from './material-requests.service';

/** B3.3: material requests. */
@Module({
  imports: [PrismaModule, StockModule, AuditModule, ApprovalsModule, PurchaseOrdersModule, RfqsModule, StockTransfersModule, BullModule.registerQueue({ name: MATERIAL_REQUEST_REORDER_QUEUE })],
  controllers: [MaterialRequestsController],
  providers: [MaterialRequestsService, MaterialRequestApprovalHandler, MaterialRequestReorderService, MaterialRequestReorderScheduler, MaterialRequestReorderProcessor],
  exports: [MaterialRequestsService, MaterialRequestReorderService],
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
