import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PlatformModule } from '../platform/platform.module';
import { SupportSessionController } from './support-session.controller';
import { SupportSessionGuard } from './support-session.guard';
import { SupportSessionAuditInterceptor } from './support-session-audit.interceptor';
import { SupportSessionService } from './support-session.service';

@Module({
  imports: [AuditModule, PlatformModule],
  controllers: [SupportSessionController],
  providers: [SupportSessionService, SupportSessionGuard, SupportSessionAuditInterceptor],
  exports: [SupportSessionService, SupportSessionGuard, SupportSessionAuditInterceptor],
})
export class SupportAccessModule {}
