import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export const PRODUCT_STOCK_STATUSES = ['in_stock', 'low_stock', 'out_of_stock', 'available'] as const;
export type ProductStockStatus = (typeof PRODUCT_STOCK_STATUSES)[number];
/** Product columns the list can be ordered by (stock is computed per request, so it is not one). */
export const PRODUCT_SORT_FIELDS = [
  'productCode',
  'description',
  'category',
  'uom',
  'sellingPrice',
  'purchasePrice',
  'isActive',
  'createdAt',
  'updatedAt',
] as const;
export type ProductSortField = (typeof PRODUCT_SORT_FIELDS)[number];
export const SORT_DIRECTIONS = ['asc', 'desc'] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];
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
      'Stock level against the minimum: out_of_stock (on hand <= 0), low_stock (above 0 and at or under the minimum), in_stock (otherwise), available (on hand above 0, low or not; a template counts when one of its variants does). Uses the shop when shop_id is given, else all accessible shops (their minimums added together).',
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

  @ApiPropertyOptional({ description: 'B3.2b: leave out item variants (their template stands for them).' })
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return undefined;
  })
  @IsBoolean()
  hide_variants?: boolean;

  @ApiPropertyOptional({ description: 'Part of the product code, name or brand, or how a barcode begins.' })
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

  @ApiPropertyOptional({ enum: PRODUCT_SORT_FIELDS, description: 'Column to order by. Default: newest first.' })
  @IsOptional()
  @IsIn(PRODUCT_SORT_FIELDS)
  sort_by?: ProductSortField;

  @ApiPropertyOptional({ enum: SORT_DIRECTIONS, default: 'asc', description: 'Order direction for sort_by.' })
  @IsOptional()
  @IsIn(SORT_DIRECTIONS)
  sort_dir?: SortDirection;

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
