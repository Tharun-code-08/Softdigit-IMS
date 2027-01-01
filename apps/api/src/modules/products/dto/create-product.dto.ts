import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ExpiryTracking, TaxPreference } from '@prisma/client';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { normalizeSpaces } from '../../../common/utils/normalize';
import { ProductPlantDto } from './product-plant.dto';
import { ProductSpecificationDto } from './product-specification.dto';
import { normalizeUom } from '../product-normalize';
import { CustomFieldsProperty } from '../../../common/config/custom-field-values';
import { ALLOWED_GST_RATES } from '../../../common/utils/gst-engine';

/**
 * Create-product payload. The product master is plant-agnostic; the per-plant
 * stock thresholds live on `plants`. At least one plant assignment is required
 * because a product with no plant cannot be transacted against.
 */
export class CreateProductDto {
  @CustomFieldsProperty()
  customFields?: Record<string, unknown>;

  @ApiPropertyOptional({ example: 'SKU-001', description: 'Left out on create: the product gets the next code of the company’s series.' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(/^[A-Z0-9_-]{1,40}$/)
  productCode?: string;

  @ApiProperty()
  @Transform(({ value }) => (typeof value === 'string' ? normalizeSpaces(value) : value))
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  description!: string;

  @ApiProperty({ example: 'pcs', description: 'Unit of measure; stored in lower case (PCS -> pcs).' })
  @Transform(({ value }) => normalizeUom(value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  uom!: string;

  @ApiProperty()
  @Transform(({ value }) => (typeof value === 'string' ? normalizeSpaces(value) : value))
  @IsString()
  category!: string;

  @ApiPropertyOptional({ description: 'Harmonized System of Nomenclature code (4, 6, or 8 digits)', nullable: true })
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  })
  @IsString()
  @Matches(/^\d{4}(\d{2}){0,2}$/, { message: 'HSN code must be 4, 6, or 8 digits' })
  hsnCode?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Null or blank clears it on update.' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? normalizeSpaces(value) : value))
  @IsString()
  @MaxLength(120)
  materialGroup?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Null or blank clears it on update.' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? normalizeSpaces(value) : value))
  @IsString()
  @MaxLength(120)
  drawingReference?: string | null;

  @ApiPropertyOptional({ example: 'Bosch', nullable: true })
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const trimmed = normalizeSpaces(value);
    return trimmed === '' ? undefined : trimmed;
  })
  @IsString()
  @MaxLength(120)
  brand?: string | null;

  @ApiPropertyOptional({ enum: TaxPreference, default: TaxPreference.TAXABLE })
  @IsOptional()
  @IsEnum(TaxPreference)
  taxPreference?: TaxPreference;

  @ApiPropertyOptional({
    description:
      'Default combined GST rate as percent (e.g. 18 for 18%). Left out, it is suggested from the category and item name (GST 2.0 slabs).',
    example: 18,
  })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  @IsIn([...ALLOWED_GST_RATES], { message: `gstRate must be one of ${ALLOWED_GST_RATES.join(', ')}` })
  gstRate?: number;

  @ApiProperty()
  @Type(() => Number)
  @Min(0)
  purchasePrice!: number;

  @ApiProperty()
  @Type(() => Number)
  @Min(0)
  sellingPrice!: number;

  @ApiPropertyOptional({ description: 'Maximum retail price printed on the pack and labels (B2.1); empty when none', nullable: true })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  mrp?: number | null;

  /**
   * Whether stock of this product carries expiry dates: NONE, OPTIONAL (the default) or MANDATORY. Opening stock of a
   * MANDATORY product needs its batch number and expiry date.
   */
  @ApiPropertyOptional({ enum: ExpiryTracking, default: ExpiryTracking.OPTIONAL })
  @IsOptional()
  @IsEnum(ExpiryTracking)
  expiryTracking?: ExpiryTracking;

  /** B3.7a: each unit has its own serial number (serials module). */
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isSerialised?: boolean;

  /** B3.7a: the warranty a sold unit carries, in months; empty when none. */
  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 240 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(240)
  warrantyMonths?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({ type: () => [ProductPlantDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ProductPlantDto)
  plants!: ProductPlantDto[];

  @ApiPropertyOptional({ type: () => [ProductSpecificationDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductSpecificationDto)
  specifications?: ProductSpecificationDto[];
}
