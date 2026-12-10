import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';

/** What the buyer confirms for the GST invoice; checked by normalizeBillingDetails. */
export class BillingDetailsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(150)
  legalName?: string | null;

  @ApiPropertyOptional({ description: '15-character GSTIN; leave empty without one' })
  @IsOptional()
  @IsString()
  @MaxLength(15)
  gstin?: string | null;

  @ApiPropertyOptional({ description: 'Two-digit GST state code' })
  @IsOptional()
  @IsString()
  @MaxLength(2)
  stateCode?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @ApiPropertyOptional({ description: 'Billing contact: invoices and billing notices are copied here as well as to the owner' })
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string | null;
}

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

  @ApiPropertyOptional({ enum: ['now', 'at_renewal'], description: 'Under the new pricing rules an upgrade can start at once (with a credit) or when the current period ends' })
  @IsOptional()
  @IsIn(['now', 'at_renewal'])
  changeMode?: 'now' | 'at_renewal';

  @ApiPropertyOptional({ type: () => BillingDetailsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BillingDetailsDto)
  billingDetails?: BillingDetailsDto;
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

/** The billing contact on its own: where invoices and billing notices are copied. Empty clears it. */
export class BillingContactDto {
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string | null;
}
