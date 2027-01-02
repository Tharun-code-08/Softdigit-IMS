import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { CustomFieldsProperty } from '../../../common/config/custom-field-values';
import { LowStockSeenDto } from '../../../common/purchasing/ordered-meanwhile';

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

  @ApiPropertyOptional({
    maxLength: 120,
    description:
      'A one-time supplier: the order is for the company\'s "One Time Supplier" record (made on first use) and keeps ' +
      'this name, the mobile number (required) and email (optional) itself, so the seller is not added to the supplier ' +
      'master. Not with rfqId or contractId. On an update, null or empty switches back to a regular supplier.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  oneTimeSupplierName?: string | null;

  @ApiPropertyOptional({ maxLength: 20, example: '+91 98765 43210', description: "The one-time supplier's mobile number (required with oneTimeSupplierName)." })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  oneTimeSupplierPhone?: string | null;

  @ApiPropertyOptional({ maxLength: 254, description: "The one-time supplier's email, optional; needed to email them the order." })
  @IsOptional()
  @IsString()
  @MaxLength(254)
  oneTimeSupplierEmail?: string | null;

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

  @ApiPropertyOptional({
    type: [LowStockSeenDto],
    description: 'For products that are ordered because they are low: what the person was shown of each. When there is more of one by now, the order is refused (ORDERED_MEANWHILE). Only looked at when the order is made',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => LowStockSeenDto)
  lowStockSeen?: LowStockSeenDto[];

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
