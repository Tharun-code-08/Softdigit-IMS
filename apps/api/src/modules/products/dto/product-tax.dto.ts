import { ApiPropertyOptional } from '@nestjs/swagger';
import { TaxPreference } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { ALLOWED_GST_RATES } from '../../../common/utils/gst-engine';

/** Query of the Compliance "Product tax" list. */
export class ListProductTaxDto {
  @ApiPropertyOptional({ description: 'Matches the product code, the description or the start of the HSN code' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ description: 'Only products with no HSN code (e-invoices and e-way bills refuse such lines)' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  missingHsn?: boolean;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** A product's tax details. A field left out is left alone. */
export class UpdateProductTaxDto {
  @ApiPropertyOptional({ nullable: true, example: '7113', description: '4, 6 or 8 digits; null or blank clears it' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @Matches(/^\d{4}(\d{2}){0,2}$/, { message: 'HSN code must be 4, 6, or 8 digits' })
  hsnCode?: string | null;

  @ApiPropertyOptional({ enum: TaxPreference })
  @IsOptional()
  @IsEnum(TaxPreference)
  taxPreference?: TaxPreference;

  @ApiPropertyOptional({ example: 18, description: "The product's own GST rate in percent; an HSN rate set in GST setup overrides it" })
  @IsOptional()
  @Type(() => Number)
  @IsIn([...ALLOWED_GST_RATES], { message: `gstRate must be one of ${ALLOWED_GST_RATES.join(', ')}` })
  gstRate?: number;
}
