import { Module } from '@nestjs/common';
import { CouponService } from './coupon.service';

/** Coupon rules and pricing. Kept free of other modules so billing and sign-up can both import it. */
@Module({
  providers: [CouponService],
  exports: [CouponService],
})
export class CouponsModule {}
