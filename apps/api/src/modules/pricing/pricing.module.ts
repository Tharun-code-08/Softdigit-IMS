import { Module } from '@nestjs/common';
import { TenantConfigModule } from '../../common/config/config.module';
import { LinePricingService } from './line-pricing.service';
import { PricingController } from './pricing.controller';
import { PricingService } from './pricing.service';

/**
 * B2.1: price lists, item prices, pricing rules and the line resolver (module key `pricing`, off by
 * default). B2.1c: LinePricingService prices the lines of quotations, orders, invoices and POS.
 */
@Module({
  imports: [TenantConfigModule],
  controllers: [PricingController],
  providers: [PricingService, LinePricingService],
  exports: [PricingService, LinePricingService],
})
export class PricingModule {}
