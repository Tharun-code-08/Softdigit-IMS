import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, IsOptional, Max, Min, ValidateIf } from 'class-validator';

/** What the columns hold: 12 digits, 3 of them after the point. */
const LARGEST = 999_999_999.999;

/** The stock levels of a product in one shop. A level that is left out stays as it is. */
export class ProductLevelsDto {
  @ApiPropertyOptional({ description: 'At or under this the product is low on stock.' })
  @ValidateIf((_levels, value) => value !== undefined)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(LARGEST)
  minStockLevel?: number;

  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Null clears it.' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(LARGEST)
  maxStockLevel?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Null clears it.' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(LARGEST)
  reorderQty?: number | null;
}
