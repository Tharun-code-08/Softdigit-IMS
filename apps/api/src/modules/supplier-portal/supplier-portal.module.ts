import { Module } from '@nestjs/common';
import { StockModule } from '../stock/stock.module';
import { SupplierPortalController } from './supplier-portal.controller';
import { SupplierPortalService } from './supplier-portal.service';
import { BillingModule } from '../billing/billing.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TenantConfigModule } from '../../common/config/config.module';
import { BusinessMailModule } from '../business-mail/business-mail.module';

@Module({
  imports: [StockModule, BillingModule, NotificationsModule, TenantConfigModule, BusinessMailModule],
  controllers: [SupplierPortalController],
  providers: [SupplierPortalService],
})
export class SupplierPortalModule {}
