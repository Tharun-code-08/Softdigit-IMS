import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateOrderDto {
  @ApiProperty({ enum: ['pro', 'plus'] })
  @IsIn(['pro', 'plus'])
  plan!: 'pro' | 'plus';

  @ApiProperty({ enum: ['monthly', 'yearly'] })
  @IsIn(['monthly', 'yearly'])
  billing!: 'monthly' | 'yearly';

  @ApiPropertyOptional({ description: 'Coupon code from the Control Center' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  couponCode?: string;
}

export class VerifyPaymentDto {
  @ApiProperty()
  @IsString()
  razorpay_order_id!: string;

  @ApiProperty()
  @IsString()
  razorpay_payment_id!: string;

  @ApiProperty()
  @IsString()
  razorpay_signature!: string;
}
