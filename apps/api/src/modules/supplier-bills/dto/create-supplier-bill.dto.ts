import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CreateSupplierBillDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  billNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  billDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ description: "Payment terms for the schedule; defaults to the supplier's, then the company's" })
  @IsOptional()
  @IsUUID()
  paymentTermsTemplateId?: string;

  @ApiPropertyOptional({ example: 'INV/2026/0417', description: "The supplier's own invoice number; each is recorded once per supplier" })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  supplierInvoiceNumber?: string;

  @ApiPropertyOptional({ example: '2026-11-12', description: "The date on the supplier's invoice" })
  @IsOptional()
  @IsDateString()
  supplierInvoiceDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;
}

/** The supplier's price for one goods-receipt line, when their invoice differs from the receipt. */
export class BillLineCostDto {
  @ApiProperty()
  @IsUUID()
  grItemId!: string;

  @ApiProperty({ example: 31.5 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  unitCost!: number;
}

export class CreateBillFromGoodsReceiptDto extends CreateSupplierBillDto {
  @ApiPropertyOptional({ type: [BillLineCostDto], description: "The supplier's prices where they differ from the receipt; the difference posts to Purchase Price Variance" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => BillLineCostDto)
  lineCosts?: BillLineCostDto[];
}

/** One line of a bill without a goods receipt: a service, an expense or an asset, charged to an account. */
export class SupplierBillLineDto {
  @ApiProperty({ example: 'Shop electricity, October' })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  description!: string;

  @ApiPropertyOptional({ description: 'The expense or asset account it is charged to (required once the books are active)' })
  @IsOptional()
  @IsUUID()
  accountId?: string;

  @ApiProperty({ example: 1 })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity!: number;

  @ApiPropertyOptional({ example: 'NOS' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  uom?: string;

  @ApiProperty({ example: 4200 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  unitCost!: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discountAmount?: number;

  @ApiPropertyOptional({
    example: 18,
    description: "Combined GST % (any notified rate); split into CGST + SGST or IGST by the supplier and shop GSTIN states. Defaults to the HSN code's rate (GST setup), else 0",
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(40)
  gstRate?: number;

  @ApiPropertyOptional({ example: 12, description: "Cess % of the taxable value; only with gstRate (without one, the HSN code's cess applies)" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(400)
  cessRate?: number;

  @ApiPropertyOptional({ example: 100, description: 'Cess per unit; only with gstRate' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  cessPerUnit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  hsnCode?: string;
}

export class CreateStandaloneSupplierBillDto extends CreateSupplierBillDto {
  @ApiProperty()
  @IsUUID()
  declare supplierId: string;

  @ApiPropertyOptional({ description: 'Defaults to your shop' })
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiProperty({ type: [SupplierBillLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SupplierBillLineDto)
  items!: SupplierBillLineDto[];
}
