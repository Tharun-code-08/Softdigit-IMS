import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { WorkspaceNoticesService } from '../email-senders/workspace-notices.service';
import { PlatformModule } from '../platform/platform.module';
import { SupportSessionController } from './support-session.controller';
import { SupportSessionGuard } from './support-session.guard';
import { SupportSessionAuditInterceptor } from './support-session-audit.interceptor';
import { SupportSessionService } from './support-session.service';

@Module({
  imports: [AuditModule, PlatformModule],
  controllers: [SupportSessionController],
  // Provided here rather than importing EmailSendersModule, which sits in the mail module's import cycle.
  providers: [SupportSessionService, SupportSessionGuard, SupportSessionAuditInterceptor, WorkspaceNoticesService],
  exports: [SupportSessionService, SupportSessionGuard, SupportSessionAuditInterceptor],
})
export class SupportAccessModule {}
