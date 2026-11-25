import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';


class StockTransferLineDto {
  @ApiProperty()
  @IsUUID()
  productId!: string;

  @ApiProperty()
  @Type(() => Number)
  @Min(0.0001)
  quantity!: number;

  @ApiProperty()
  @IsString()
  uom!: string;

  /** B3.7d: a serialised product's serials, one per unit (serials module). */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serialNumbers?: string[];
}

export class CreateStockTransferDto {
  @ApiPropertyOptional({ description: 'B3.3c: the approved material request (to move goods to the destination shop) it fills' })
  @IsOptional()
  @IsUUID()
  materialRequestId?: string;

  @ApiProperty()
  @IsUUID()
  fromShopId!: string;

  @ApiProperty()
  @IsUUID()
  toShopId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  fromStorageLocationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  toStorageLocationId?: string;

  @ApiProperty({ example: '2026-05-26' })
  @IsDateString()
  transferDate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({
    description: 'Client-supplied idempotency key (same contract as PO/SO/GR/Invoice create)',
  })
  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @ApiProperty({ type: [StockTransferLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => StockTransferLineDto)
  items!: StockTransferLineDto[];
}

export class PostTransferSerialsDto {
  @ApiProperty()
  @IsUUID()
  itemId!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serialNumbers!: string[];
}

/** B3.7d: posting a draft transfer: the serials of its serialised lines, when the draft has none. */
export class PostStockTransferDto {
  @ApiPropertyOptional({ type: [PostTransferSerialsDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PostTransferSerialsDto)
  lines?: PostTransferSerialsDto[];
}
