import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BarcodeType } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateBarcodeDto {
  @ApiProperty({ description: 'Raw barcode value (normalized server-side)' })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  barcodeValue!: string;

  @ApiPropertyOptional({ enum: BarcodeType, default: BarcodeType.CODE128 })
  @IsOptional()
  @IsEnum(BarcodeType)
  barcodeType?: BarcodeType;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;

  @ApiPropertyOptional({ description: 'Optional ID of the supplier' })
  @IsOptional()
  @IsString()
  supplierId?: string;

  @ApiPropertyOptional({ description: "B3.1d: one of the product's units this barcode is on (a box); empty is one stock unit" })
  @IsOptional()
  @IsUUID()
  uomId?: string;
}

/** B3.1d: an internal barcode for one of the product's units. */
export class GenerateBarcodeDto {
  @ApiPropertyOptional({ description: "One of the product's units; empty is the stock unit" })
  @IsOptional()
  @IsUUID()
  uomId?: string;
}
