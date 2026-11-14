import { Module } from '@nestjs/common';
import { ApprovalService } from './services/approval.service';
import { ApprovalHandlerRegistry } from './services/approval-handler.registry';
import { ApprovalController } from './approvals.controller';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  providers: [ApprovalService, ApprovalHandlerRegistry],
  controllers: [ApprovalController],
  exports: [ApprovalService, ApprovalHandlerRegistry],
})
export class ApprovalsModule {}
