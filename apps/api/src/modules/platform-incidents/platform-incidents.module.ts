import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { PlatformNotificationsModule } from '../platform-notifications/platform-notifications.module';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PlatformIncidentsController, PlatformMaintenanceController, StatusNoticesController } from './platform-incidents.controller';
import { PlatformIncidentsService } from './platform-incidents.service';

/** Incidents, maintenance and customer service notices (Control Center release 8). */
@Module({
  imports: [PrismaModule, PlatformNotificationsModule],
  controllers: [PlatformIncidentsController, PlatformMaintenanceController, StatusNoticesController],
  providers: [PlatformAdminGuard, PlatformAuditService, PlatformIncidentsService],
})
export class PlatformIncidentsModule {}
