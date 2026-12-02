import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { IsExpiryDate, trimToUndefined } from '../product-normalize';

/**
 * Batch and expiry describe the opening stock a new assignment posts. They are optional here (checked for shape
 * when given): whether they are required depends on the product's expiry tracking, which only the service knows,
 * so the service requires them for opening stock of a product whose expiry dates are mandatory.
 */

/**
 * One plant assignment for a product. A product is stocked at zero or more
 * plants; each assignment carries the per-plant storage location and stock
 * thresholds. The (productId, shopId) tuple is enforced unique at the DB
 * level so the same product is never assigned to the same plant twice.
 */
export class ProductPlantDto {
  @ApiPropertyOptional({
    description:
      'Id of the existing assignment being edited (update only). Existing assignments keep their opening stock and do not need batch/expiry.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ description: 'Plant (shop) the product is being assigned to.' })
  @IsUUID()
  shopId!: string;

  @ApiPropertyOptional({ description: 'Optional storage location within the plant.' })
  @IsOptional()
  @IsUUID()
  storageLocationId?: string;

  @ApiProperty({ description: 'Opening stock seeded as an OPENING ledger entry when the assignment is created.' })
  @Type(() => Number)
  @Min(0)
  openingStock!: number;

  @ApiPropertyOptional({ description: 'Batch number for opening stock (required when the product’s expiry tracking is MANDATORY).' })
  @Transform(({ value }) => trimToUndefined(value))
  @ValidateIf((plant) => plant.batchNumber != null)
  @IsNotEmpty()
  @IsString()
  @MaxLength(60)
  batchNumber?: string;

  @ApiPropertyOptional({
    description:
      'Expiry date for opening stock (YYYY-MM-DD or ISO timestamp; required when the product’s expiry tracking is MANDATORY).',
  })
  @Transform(({ value }) => trimToUndefined(value))
  @ValidateIf((plant) => plant.expiryDate != null)
  @IsNotEmpty()
  @IsExpiryDate()
  expiryDate?: string;

  @ApiPropertyOptional({ description: 'Per-plant minimum stock level used by reorder alerts.', default: 0 })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  minStockLevel?: number;

  @ApiPropertyOptional({ description: 'Optional per-plant maximum stock level.' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  maxStockLevel?: number;

  @ApiPropertyOptional({ description: 'Optional per-plant reorder quantity.' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  reorderQty?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
