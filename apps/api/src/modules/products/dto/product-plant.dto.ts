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
 * Batch and expiry describe the opening stock a new assignment posts, so they
 * are required only then. An existing assignment (sent back with its `id`)
 * never re-posts opening stock, and older ones were saved without batch or
 * expiry, so editing them must not demand either. The service re-checks this
 * against the stored assignments, so a client cannot skip it by sending an id.
 */
export function requiresOpeningBatch(plant: { id?: unknown; openingStock?: unknown }): boolean {
  return Number(plant.openingStock ?? 0) > 0 && !plant.id;
}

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

  @ApiPropertyOptional({ description: 'Batch number for opening stock (required when a new assignment has openingStock > 0).' })
  @Transform(({ value }) => trimToUndefined(value))
  @ValidateIf((plant) => requiresOpeningBatch(plant) || plant.batchNumber != null)
  @IsNotEmpty({ message: 'Batch number is required when opening stock is greater than 0' })
  @IsString()
  @MaxLength(60)
  batchNumber?: string;

  @ApiPropertyOptional({
    description:
      'Expiry date for opening stock (YYYY-MM-DD or ISO timestamp; required when a new assignment has openingStock > 0).',
  })
  @Transform(({ value }) => trimToUndefined(value))
  @ValidateIf((plant) => requiresOpeningBatch(plant) || plant.expiryDate != null)
  @IsNotEmpty({ message: 'Expiry date is required when opening stock is greater than 0' })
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
