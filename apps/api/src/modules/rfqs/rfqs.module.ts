import { Module } from '@nestjs/common';
import { MailModule } from '../../common/mail/mail.module';
import { BusinessMailModule } from '../business-mail/business-mail.module';
import { EmailNotificationsModule } from '../email-notifications/email-notifications.module';
import { StockModule } from '../stock/stock.module';
import { BillingModule } from '../billing/billing.module';
import { RfqsController } from './rfqs.controller';
import { RfqsService } from './rfqs.service';
import { MaterialRequestLinksModule } from '../material-requests/links/material-request-links.module';

@Module({
  imports: [StockModule, BillingModule, MailModule, BusinessMailModule, EmailNotificationsModule, MaterialRequestLinksModule],
  controllers: [RfqsController],
  providers: [RfqsService],
  exports: [RfqsService],
})
export class RfqsModule {}

