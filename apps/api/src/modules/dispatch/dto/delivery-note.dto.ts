import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsEnum, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { DeliveryNoteStatus } from '@prisma/client';
import { CursorPageDto } from '../../../common/dto/cursor-page.dto';

export class DeliveryNoteLineDto {
  @ApiProperty()
  @IsUUID()
  salesOrderItemId!: string;

  /** In the stock unit; at most what is still to ship on the line. */
  @ApiProperty({ minimum: 0.001 })
  @Type(() => Number)
  // Three outside the Guest house template (checked by the service).
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  quantity!: number;

  /** B3.7b: a serialised product's serials, one per unit delivered (serials module). */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serialNumbers?: string[];
}

export class CreateDeliveryNoteDto {
  @ApiProperty()
  @IsUUID()
  salesOrderId!: string;

  /** The lines and quantities to deliver; left out, everything still to ship. */
  @ApiPropertyOptional({ type: [DeliveryNoteLineDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => DeliveryNoteLineDto)
  items?: DeliveryNoteLineDto[];

  @ApiPropertyOptional({ example: '2027-01-17' })
  @IsOptional()
  @IsDateString({ strict: true })
  dnDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiPropertyOptional({ description: 'Client-supplied idempotency key (or the X-Idempotency-Key header): a repeat with the same key returns the note it made' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  idempotencyKey?: string;
}

/** A draft's lines (replaced as a whole) and notes. */
export class UpdateDeliveryNoteDto {
  @ApiProperty({ type: [DeliveryNoteLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => DeliveryNoteLineDto)
  items!: DeliveryNoteLineDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class ListDeliveryNotesDto extends CursorPageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shop_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sales_order_id?: string;

  @ApiPropertyOptional({ enum: DeliveryNoteStatus })
  @IsOptional()
  @IsEnum(DeliveryNoteStatus)
  status?: DeliveryNoteStatus;

  @ApiPropertyOptional({ description: 'Delivery note number, customer name or order number contains (case-insensitive)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

/** B3.5d: the notes to pick (`?ids=a,b`). */
export class PickListDto {
  @ApiProperty({ type: [String], description: 'Comma-separated delivery note ids, of one shop' })
  @Transform(({ value }) => (Array.isArray(value) ? value : String(value ?? '').split(',')).map((v: string) => v.trim()).filter(Boolean))
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  ids!: string[];
}
