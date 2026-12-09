import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ReasonedChangeDto } from '../../platform/platform-change.dto';

/** A new coupon; the reason and request id follow the rule for every platform-admin change. */
export class CreateCouponDto extends ReasonedChangeDto {
  @ApiProperty({ example: 'LAUNCH50', description: 'Letters, numbers, - and _; stored in upper case' })
  @IsString()
  @Matches(/^\s*[A-Za-z0-9_-]{3,32}\s*$/, { message: 'Code must be 3–32 letters, numbers, - or _' })
  code!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string | null;

  @ApiProperty({ enum: ['PERCENT', 'AMOUNT', 'BONUS_MONTHS'] })
  @IsIn(['PERCENT', 'AMOUNT', 'BONUS_MONTHS'])
  discountType!: 'PERCENT' | 'AMOUNT' | 'BONUS_MONTHS';

  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  @ValidateIf((o: CreateCouponDto) => o.discountType === 'PERCENT')
  @IsInt()
  @Min(1)
  @Max(100)
  percentOff?: number | null;

  @ApiPropertyOptional({ description: 'Discount in paise (₹1 = 100)' })
  @ValidateIf((o: CreateCouponDto) => o.discountType === 'AMOUNT')
  @IsInt()
  @Min(1)
  amountOffPaise?: number | null;

  @ApiPropertyOptional({ minimum: 1, maximum: 24, description: 'Free months added to the first period, at the same price' })
  @ValidateIf((o: CreateCouponDto) => o.discountType === 'BONUS_MONTHS')
  @IsInt()
  @Min(1)
  @Max(24)
  bonusMonths?: number | null;

  @ApiPropertyOptional({ description: 'How many workspaces may use the code; empty = no limit' })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxRedemptions?: number | null;

  @ApiPropertyOptional({ enum: ['pro', 'plus'], isArray: true, description: 'Empty = every plan' })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(['pro', 'plus'], { each: true })
  plans?: ('pro' | 'plus')[];

  @ApiPropertyOptional({ enum: ['monthly', 'yearly'], isArray: true, description: 'Empty = both' })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(['monthly', 'yearly'], { each: true })
  billingCycles?: ('monthly' | 'yearly')[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  validFrom?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  validUntil?: string | null;
}

export class UpdateCouponDto extends ReasonedChangeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string | null;

  @ApiPropertyOptional({ enum: ['PERCENT', 'AMOUNT', 'BONUS_MONTHS'] })
  @IsOptional()
  @IsIn(['PERCENT', 'AMOUNT', 'BONUS_MONTHS'])
  discountType?: 'PERCENT' | 'AMOUNT' | 'BONUS_MONTHS';

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  percentOff?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  amountOffPaise?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(24)
  bonusMonths?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(1)
  maxRedemptions?: number | null;

  @ApiPropertyOptional({ enum: ['pro', 'plus'], isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(['pro', 'plus'], { each: true })
  plans?: ('pro' | 'plus')[];

  @ApiPropertyOptional({ enum: ['monthly', 'yearly'], isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(['monthly', 'yearly'], { each: true })
  billingCycles?: ('monthly' | 'yearly')[];

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsISO8601()
  validFrom?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsISO8601()
  validUntil?: string | null;
}

/** Customer-side check of a code before paying. */
export class CouponQuoteDto {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  code!: string;

  @ApiProperty({ enum: ['pro', 'plus'] })
  @IsIn(['pro', 'plus'])
  plan!: 'pro' | 'plus';

  @ApiProperty({ enum: ['monthly', 'yearly'] })
  @IsIn(['monthly', 'yearly'])
  billing!: 'monthly' | 'yearly';
}
