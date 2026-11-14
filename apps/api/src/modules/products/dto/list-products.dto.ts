import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export const PRODUCT_STOCK_STATUSES = ['in_stock', 'low_stock', 'out_of_stock'] as const;
export type ProductStockStatus = (typeof PRODUCT_STOCK_STATUSES)[number];
import { CustomFieldFilterProperty } from '../../../common/config/custom-field-values';

/**
 * Canonical query params for the products list endpoint.
 *
 * Naming convention: snake_case is canonical for query parameters in this API.
 * Legacy camelCase aliases (`shopId`, `isActive`) remain accepted for backward
 * compatibility but are deprecated and will be removed in a future release.
 */
export class ListProductsDto {
  @CustomFieldFilterProperty()
  cf?: string;

  @ApiPropertyOptional({ description: 'Restrict to a shop. Required for multi-shop accounts.' })
  @IsOptional()
  @IsUUID()
  shop_id?: string;

  @ApiPropertyOptional({ deprecated: true, description: 'Deprecated alias for `shop_id`.' })
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({
    enum: PRODUCT_STOCK_STATUSES,
    description:
      'Stock level against the minimum: out_of_stock (on hand <= 0), low_stock (above 0 and at or under the minimum), in_stock (otherwise). Uses the shop when shop_id is given, else all accessible shops (their minimums added together).',
  })
  @IsOptional()
  @IsIn(PRODUCT_STOCK_STATUSES)
  stock_status?: ProductStockStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return undefined;
  })
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({ deprecated: true, description: 'Deprecated alias for `is_active`.' })
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return undefined;
  })
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Substring match on product code or description.' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 500, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  @ApiPropertyOptional({
    description:
      'When true, list all company products (any plant assignment). shop_id still scopes stock display when provided.',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return undefined;
  })
  @IsBoolean()
  company_catalog?: boolean;
}
