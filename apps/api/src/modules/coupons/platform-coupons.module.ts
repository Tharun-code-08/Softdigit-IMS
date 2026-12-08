import { Module } from '@nestjs/common';
import { PlatformModule } from '../platform/platform.module';
import { CouponsModule } from './coupons.module';
import { PlatformCouponsController } from './platform-coupons.controller';

/** Control Center endpoints for coupons; separate from CouponsModule to keep billing free of the platform module. */
@Module({
  imports: [CouponsModule, PlatformModule],
  controllers: [PlatformCouponsController],
})
export class PlatformCouponsModule {}
