import { Module } from '@nestjs/common';
import { MailModule } from '../../common/mail/mail.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { PlatformModule } from '../platform/platform.module';
import { PlatformNotificationsModule } from '../platform-notifications/platform-notifications.module';
import { PlatformLeadsController } from './platform-leads.controller';
import { PublicLeadsController } from './public-leads.controller';
import { SalesLeadsService } from './sales-leads.service';

/** "Talk to us": the public form and the Control Center's Leads page. */
@Module({
  imports: [PrismaModule, MailModule, PlatformModule, PlatformNotificationsModule],
  controllers: [PublicLeadsController, PlatformLeadsController],
  providers: [SalesLeadsService],
  exports: [SalesLeadsService],
})
export class PlatformLeadsModule {}
