import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsNumber,
  IsObject,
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

  @ApiPropertyOptional({ example: { '9b2f…': '4c1d…' }, description: 'Accounting dimensions (slice 10.1b): { dimensionId: valueId } for its expense lines (on a bill from a goods receipt, its price variance)' })
  @IsOptional()
  @IsObject()
  dimensions?: Record<string, string>;

  @ApiPropertyOptional({
    description:
      'Reverse charge: you pay the GST to the government, not the supplier. The supplier is owed the value before GST; the tax posts to Input RCM and Output RCM.',
  })
  @IsOptional()
  @IsBoolean()
  reverseCharge?: boolean;

  @ApiPropertyOptional({
    description:
      'An import, from a supplier outside India (slice 9.4): its GST is IGST; its goods carry none (the IGST is paid at customs, on the bill of entry), and under reverse charge it is an import of services. Defaults to a bill in a foreign currency or from a supplier whose country is not India.',
  })
  @IsOptional()
  @IsBoolean()
  isImport?: boolean;

  @ApiPropertyOptional({ description: "The TDS section the bill deducts under; defaults to the supplier's" })
  @IsOptional()
  @IsUUID()
  tdsSectionId?: string;

  @ApiPropertyOptional({ description: "Deduct no TDS on this bill, whatever the supplier's section" })
  @IsOptional()
  @IsBoolean()
  skipTds?: boolean;

  @ApiPropertyOptional({ example: 'USD', description: "The bill's currency when it is not the base currency (an import): its amounts are in it" })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional({ example: 83.25, description: "A foreign-currency bill's rate to the base currency (defaults to the company rate on its date)" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 8 })
  @Min(0.00000001)
  exchangeRate?: number;

  @ApiPropertyOptional({ description: 'Client-supplied idempotency key (or the X-Idempotency-Key header): a repeat with the same key returns the bill it made' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  idempotencyKey?: string;
}

/** One goods-receipt line on its bill: the supplier's price where their invoice differs from the receipt, and the GST they charged. */
export class ReceiptBillLineDto {
  @ApiProperty()
  @IsUUID()
  grItemId!: string;

  @ApiPropertyOptional({ example: 31.5, description: "The supplier's price, where it differs from the receipt's; the difference posts to Purchase Price Variance" })
  @IsOptional()
  // Two outside the Guest house template (checked by the service).
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  unitCost?: number;

  @ApiPropertyOptional({
    example: 18,
    description:
      "Combined GST % (any notified rate). Defaults to the product's HSN code rate, else its own rate, when the supplier has a GSTIN or the bill is reverse charge; otherwise 0",
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(40)
  gstRate?: number;

  @ApiPropertyOptional({ example: 12, description: 'Cess % of the value before GST; only with gstRate' })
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

  @ApiPropertyOptional({ description: 'The input tax can be claimed (default). False for blocked credit: the tax posts to Purchase Price Variance, a cost' })
  @IsOptional()
  @IsBoolean()
  itcEligible?: boolean;
}

export class CreateBillFromGoodsReceiptDto extends CreateSupplierBillDto {
  @ApiPropertyOptional({ type: [ReceiptBillLineDto], description: "Per receipt line: the supplier's price where it differs, the GST they charged, and whether its input tax can be claimed" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ReceiptBillLineDto)
  lines?: ReceiptBillLineDto[];

  @ApiPropertyOptional({ type: [ReceiptBillLineDto], description: 'The earlier name for lines (give one or the other)', deprecated: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ReceiptBillLineDto)
  lineCosts?: ReceiptBillLineDto[];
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
  // Three outside the Guest house template, and two for the cost (checked by the service).
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  quantity!: number;

  @ApiPropertyOptional({ example: 'NOS' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  uom?: string;

  @ApiProperty({ example: 4200 })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  unitCost!: number;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discountAmount?: number;

  @ApiPropertyOptional({
    example: 18,
    description:
      "Combined GST % (any notified rate); split into CGST + SGST or IGST by the supplier and shop GSTIN states. Defaults to the HSN code's rate (GST setup) when the supplier has a GSTIN or the bill is reverse charge; otherwise 0",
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

  @ApiPropertyOptional({ description: "The input tax can be claimed (default). False for blocked credit: the tax is charged to the line's account" })
  @IsOptional()
  @IsBoolean()
  itcEligible?: boolean;

  @ApiPropertyOptional({ example: '2026-12-01', description: "A service over a period: its first day (with serviceEndDate). The cost waits in Deferred Expense and is recognized month by month into the line's account." })
  @IsOptional()
  @IsDateString()
  serviceStartDate?: string;

  @ApiPropertyOptional({ example: '2027-11-30', description: 'A service over a period: its last day (with serviceStartDate)' })
  @IsOptional()
  @IsDateString()
  serviceEndDate?: string;

  @ApiPropertyOptional({ example: { '9b2f…': '4c1d…' }, description: "Accounting dimensions of this line, over the bill's" })
  @IsOptional()
  @IsObject()
  dimensions?: Record<string, string>;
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
