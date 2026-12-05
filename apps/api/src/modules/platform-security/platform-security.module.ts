import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PlatformSecurityController } from './platform-security.controller';
import { PlatformSecurityService } from './platform-security.service';

/** Security Center (Control Center release 8). */
@Module({
  imports: [PrismaModule],
  controllers: [PlatformSecurityController],
  providers: [PlatformAdminGuard, PlatformAuditService, PlatformSecurityService],
})
export class PlatformSecurityModule {}
