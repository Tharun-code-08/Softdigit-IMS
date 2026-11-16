import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RecurringFrequency } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsISO8601, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class SaveBillingPlanDto {
  @ApiProperty({ example: 'Annual maintenance, standard' }) @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiProperty({ example: 2500, description: 'Per unit, per period, before GST' }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999_999_999_999) price!: number;
  @ApiProperty({ enum: RecurringFrequency, description: 'How long a period is; fixed once a subscription uses the plan' }) @IsEnum(RecurringFrequency) frequency!: RecurringFrequency;
  @ApiPropertyOptional({ example: 18, nullable: true, description: "GST % on its invoice lines; none leaves it to the HSN/SAC code's rate" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  gstRate?: number | null;
  @ApiPropertyOptional({ example: '998719', description: 'HSN or SAC code for its invoice lines' }) @IsOptional() @IsString() @MaxLength(20) hsnCode?: string;
  @ApiPropertyOptional({ description: 'An inactive plan cannot be put on a subscription; those that have it carry on' }) @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CustomerSubscriptionItemDto {
  @ApiProperty() @IsUUID() planId!: string;
  @ApiPropertyOptional({ description: "Shown on the invoice line instead of the plan's name" }) @IsOptional() @IsString() @MaxLength(200) description?: string;
  @ApiPropertyOptional({ example: 1, default: 1 }) @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(999_999_999) quantity?: number;
  @ApiPropertyOptional({ example: 2250, nullable: true, description: "This customer's price per unit per period; none follows the plan's price as it is when each period is invoiced" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999_999_999_999)
  unitPrice?: number | null;
}

export class SaveCustomerSubscriptionDto {
  @ApiProperty({ description: 'Fixed once the subscription is made. Its invoices are made in the customer’s shop.' }) @IsUUID() customerId!: string;

  @ApiProperty({ example: '2026-12-01', description: 'The first day of the first period; fixed once a period has been invoiced' })
  @IsISO8601({ strict: true })
  startDate!: string;

  @ApiPropertyOptional({ example: '2027-11-30', nullable: true, description: 'No period starting after this day is invoiced; none runs on until cancelled' })
  @IsOptional()
  @IsISO8601({ strict: true })
  endDate?: string | null;

  @ApiPropertyOptional({ default: true, description: 'Invoice each period on the day it starts; otherwise the day after it has ended' })
  @IsOptional()
  @IsBoolean()
  billInAdvance?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Recognize the revenue over each period (deferred revenue) instead of on the invoice date; needs active books' })
  @IsOptional()
  @IsBoolean()
  spreadRevenue?: boolean;

  @ApiPropertyOptional({ nullable: true, description: "Payment terms for its invoices; none uses the customer's, then the company's" })
  @IsOptional()
  @IsUUID()
  paymentTermsTemplateId?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) remarks?: string;

  @ApiProperty({ type: [CustomerSubscriptionItemDto], description: 'The plans billed each period: all of one frequency' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CustomerSubscriptionItemDto)
  items!: CustomerSubscriptionItemDto[];
}

export class CancelCustomerSubscriptionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
