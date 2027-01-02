import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsNumber, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { PurchaseOrderStatus } from '@prisma/client';
import { CustomFieldFilterProperty } from '../../../common/config/custom-field-values';

/** TO_RECEIVE is CONFIRMED and PARTIALLY_RECEIVED together: every order that still waits for goods. */
export const PO_LIFECYCLES = ['DRAFT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'CANCELLED', 'TO_RECEIVE'] as const;
export type PoLifecycle = (typeof PO_LIFECYCLES)[number];

export class ListPurchaseOrdersDto {
  @CustomFieldFilterProperty()
  cf?: string;

  @ApiPropertyOptional({ description: 'Filter by shop (respects user scope)' })
  @IsOptional()
  @IsUUID()
  shop_id?: string;

  @ApiPropertyOptional({ description: 'Search PO number or supplier', example: 'PO-202405 / Bosch' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by supplier name (contains)' })
  @IsOptional()
  @IsString()
  supplier?: string;

  @ApiPropertyOptional({ enum: PO_LIFECYCLES, description: 'Filter by receipt lifecycle. TO_RECEIVE: confirmed orders with something still to come' })
  @IsOptional()
  @IsIn(PO_LIFECYCLES)
  lifecycle?: PoLifecycle;

  @ApiPropertyOptional({ enum: PurchaseOrderStatus })
  @IsOptional()
  @IsEnum(PurchaseOrderStatus)
  status?: PurchaseOrderStatus;

  @ApiPropertyOptional({ description: 'Page number (1-indexed)', example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ description: 'Items per page (1-100)', example: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number;

  // Backwards-compatible cursor/take knobs for existing clients.
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  take?: number;
}
