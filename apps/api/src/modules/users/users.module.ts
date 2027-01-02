import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { CacheModule } from '../../common/cache/cache.module';
import { BillingModule } from '../billing/billing.module';
import { EmailNotificationsModule } from '../email-notifications/email-notifications.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { SecurityAlertsService } from '../auth/security-alerts.service';
import { AccountEmailsService } from '../auth/account-emails.service';
import { UserInvitationsService } from './user-invitations.service';
import { UserShopAccessService } from './user-shop-access.service';

@Module({
  imports: [HrOfficeModule, BillingModule, EmailNotificationsModule, CacheModule],
  controllers: [UsersController],
  providers: [UsersService, UserInvitationsService, UserShopAccessService, SecurityAlertsService, AccountEmailsService],
})
export class UsersModule {}
