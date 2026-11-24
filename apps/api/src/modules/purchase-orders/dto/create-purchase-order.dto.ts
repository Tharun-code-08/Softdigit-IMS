import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsOptional, IsString, IsUUID, Min, ValidateNested } from 'class-validator';
import { CustomFieldsProperty } from '../../../common/config/custom-field-values';

class PoLine {
  @ApiPropertyOptional({ description: 'Optional when lineDescription is provided (service line)' })
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional({ description: 'Custom description to print on the PO line' })
  @IsOptional()
  @IsString()
  lineDescription?: string;

  @ApiPropertyOptional({ description: 'Optional line category (e.g., Service)' })
  @IsOptional()
  @IsString()
  lineCategory?: string;

  @ApiPropertyOptional({ description: 'RFQ line this PO line fulfills' })
  @IsOptional()
  @IsUUID()
  rfqItemId?: string;

  @ApiProperty()
  @Type(() => Number)
  @Min(0.0001)
  orderQty!: number;

  @ApiProperty()
  @Type(() => Number)
  @Min(0)
  rate!: number;

  @ApiPropertyOptional({ description: "B3.1b-2: the unit orderQty and rate are in (one of the product's units); defaults to its stock unit" })
  @IsOptional()
  @IsString()
  uom?: string;
}

export class CreatePurchaseOrderDto {
  @CustomFieldsProperty()
  customFields?: Record<string, unknown>;

  @ApiPropertyOptional({ description: "B3.4b: the supplier record (this company's); the supplier text then takes its name. Left out, a supplier whose name or code matches the text is linked when exactly one does." })
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({ description: 'B3.3c: the approved material request (to buy, for this shop) the order is made from' })
  @IsOptional()
  @IsUUID()
  materialRequestId?: string;

  @ApiPropertyOptional({ description: 'Optional manual PO number (must be unique)' })
  @IsOptional()
  @IsString()
  poNumber?: string;

  @ApiProperty()
  @IsDateString()
  poDate!: string;

  @ApiProperty()
  @IsUUID()
  shopId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  contractId?: string;

  @ApiPropertyOptional({ description: 'RFQ that this PO fulfills' })
  @IsOptional()
  @IsUUID()
  rfqId?: string;

  @ApiProperty()
  @IsString()
  supplier!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiProperty({ type: [PoLine] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PoLine)
  items!: PoLine[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @ApiPropertyOptional({ description: 'If true, email the PO to the supplier after creation' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  sendToSupplier?: boolean;

  @ApiPropertyOptional({ description: 'If true, create as CONFIRMED when sending to supplier' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  confirmOnSend?: boolean;
}
