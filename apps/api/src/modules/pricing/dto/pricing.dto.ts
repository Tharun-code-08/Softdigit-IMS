import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { PriceListKind, PricingRuleScope } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** B2.1 pricing: price lists, their item prices, pricing rules and the resolver. */

export class CreatePriceListDto {
  @ApiProperty({ example: 'Wholesale' }) @IsString() @Length(1, 120) name!: string;
  @ApiPropertyOptional({ enum: PriceListKind }) @IsOptional() @IsEnum(PriceListKind) kind?: PriceListKind;
  @ApiPropertyOptional({ description: 'ISO currency; empty is the base currency' }) @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
  @ApiPropertyOptional({ description: 'A shop’s list' }) @IsOptional() @IsUUID() shopId?: string | null;
  @ApiPropertyOptional({ description: 'One customer’s list' }) @IsOptional() @IsUUID() customerId?: string | null;
  @ApiPropertyOptional({ description: 'B2.2: a customer group’s list (it and the groups under it)' }) @IsOptional() @IsUUID() customerGroupId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UpdatePriceListDto extends PartialType(CreatePriceListDto) {}

export class ItemPriceDto {
  @ApiProperty() @IsUUID() productId!: string;
  @ApiPropertyOptional({ description: 'Unit; empty is the product’s own' }) @IsOptional() @IsString() @MaxLength(40) uom?: string | null;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) rate!: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() validFrom?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsDateString() validUpto?: string | null;
}
export class UpdateItemPriceDto extends PartialType(ItemPriceDto) {}
export class ReplaceItemPricesDto {
  @ApiProperty({ type: [ItemPriceDto] }) @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => ItemPriceDto) items!: ItemPriceDto[];
}

export class CreatePricingRuleDto {
  @ApiProperty() @IsString() @Length(1, 120) name!: string;
  @ApiPropertyOptional({ enum: PriceListKind }) @IsOptional() @IsEnum(PriceListKind) kind?: PriceListKind;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(-1000) @Max(1000) priority?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() stackable?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() stopFurther?: boolean;
  @ApiPropertyOptional({ enum: PricingRuleScope }) @IsOptional() @IsEnum(PricingRuleScope) scope?: PricingRuleScope;
  @ApiPropertyOptional() @IsOptional() @IsUUID() productId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) category?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) brand?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsUUID() customerId?: string | null;
  @ApiPropertyOptional({ description: 'B2.2: customers in this group or a group under it' }) @IsOptional() @IsUUID() customerGroupId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsUUID() shopId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) minQty?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) maxQty?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) minAmount?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) maxAmount?: number | null;
  @ApiPropertyOptional({ description: 'Exactly one of discountPercent, rate, freeQty' }) @IsOptional() @IsNumber() @Min(0.0001) @Max(100) discountPercent?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) rate?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0.001) freeQty?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsDateString() validFrom?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsDateString() validUpto?: string | null;
}
export class UpdatePricingRuleDto extends PartialType(CreatePricingRuleDto) {}

export class ResolveLineDto {
  @ApiPropertyOptional({ description: 'Echoed back; defaults to the line’s index' }) @IsOptional() @IsString() @MaxLength(64) key?: string;
  @ApiProperty() @IsUUID() productId!: string;
  @ApiProperty() @IsNumber() @Min(0.001) quantity!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) uom?: string;
  @ApiPropertyOptional({ description: 'B3.1c-3: the unit the line is entered in (quantity stays in the stock unit); a list rate for it is used' }) @IsOptional() @IsString() @MaxLength(40) entryUom?: string;
  @ApiPropertyOptional({ description: 'Stock units in one entryUom' }) @IsOptional() @IsNumber() @Min(0.000001) factor?: number;
}
export class ResolvePricesDto {
  @ApiPropertyOptional({ enum: PriceListKind }) @IsOptional() @IsEnum(PriceListKind) kind?: PriceListKind;
  @ApiPropertyOptional() @IsOptional() @IsUUID() customerId?: string;
  @ApiPropertyOptional({ description: 'Defaults to the working shop' }) @IsOptional() @IsUUID() shopId?: string;
  @ApiPropertyOptional({ description: "B4a: a till's price list, used in place of the shop's" }) @IsOptional() @IsUUID() priceListId?: string;
  @ApiPropertyOptional({ description: 'Document date; defaults to today in the company’s time zone' }) @IsOptional() @IsDateString() date?: string;
  @ApiProperty({ type: [ResolveLineDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ResolveLineDto) lines!: ResolveLineDto[];
}
