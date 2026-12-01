import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsEmail, IsEnum, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { SupplierReturnReasonCode } from '@prisma/client';

export class CreateSupplierReturnItemDto {
  @ApiProperty()
  @IsUUID()
  goodsReceiptItemId!: string;

  @ApiProperty({ description: 'Quantity to return from the selected goods receipt line' })
  @Type(() => Number)
  @Min(0.0001)
  returnQty!: number;

  @ApiProperty({ enum: SupplierReturnReasonCode })
  @IsEnum(SupplierReturnReasonCode)
  reasonCode!: SupplierReturnReasonCode;

  /** B3.7c: a serialised product's serials, one per unit (serials module). */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serialNumbers?: string[];
}

export class CreateSupplierReturnDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  returnDate?: string;

  @ApiProperty()
  @IsUUID()
  goodsReceiptId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  supplierRef?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  internalCcEmail?: string;

  @ApiProperty({ type: [CreateSupplierReturnItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateSupplierReturnItemDto)
  items!: CreateSupplierReturnItemDto[];

  @ApiPropertyOptional({ description: 'Client-supplied idempotency key (or the X-Idempotency-Key header): a repeat with the same key returns the return it made' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  idempotencyKey?: string;
}
