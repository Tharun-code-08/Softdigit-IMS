import { Module } from '@nestjs/common';
import { HrOfficeModule } from '../../common/auth/hr-office.module';
import { TenantConfigModule } from '../../common/config/config.module';
import { ExtensionsModule } from '../extensions/extensions.module';
import { BillingModule } from '../billing/billing.module';
import { PlatformNotificationsModule } from '../platform-notifications/platform-notifications.module';
import { MeConfigController } from './me-config.controller';
import { MeConfigService } from './me-config.service';

@Module({
  imports: [TenantConfigModule, ExtensionsModule, PlatformNotificationsModule, BillingModule, HrOfficeModule],
  controllers: [MeConfigController],
  providers: [MeConfigService],
})
export class MeConfigModule {}
