import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNumber, IsOptional, IsPositive, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';

/** One partial shipment of a sales order line; the rest stays on backorder. */
export class FulfillSalesOrderItemDto {
  @ApiProperty({ example: 5, description: 'Quantity to ship now; at most what remains on the line' })
  // Three outside the Guest house template (checked by the service).
  @IsNumber({ maxDecimalPlaces: 4 })
  @IsPositive()
  quantity!: number;

  /** B3.7b: a serialised product's serials, one per unit (serials module). */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serialNumbers?: string[];
}

export class FulfillSerialsLineDto {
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

/** B3.7b: fulfilling a whole order: the serials of its serialised lines. */
export class FulfillSalesOrderDto {
  @ApiPropertyOptional({ type: [FulfillSerialsLineDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => FulfillSerialsLineDto)
  lines?: FulfillSerialsLineDto[];
}
