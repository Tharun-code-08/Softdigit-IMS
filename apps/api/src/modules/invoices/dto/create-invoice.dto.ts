import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { GstInvoiceType } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsNumber, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { CustomFieldsProperty } from '../../../common/config/custom-field-values';

export class InvoiceItemDto {
  @ApiPropertyOptional({ description: 'Fills description, unit, price, GST rate and HSN unless given' })
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional({ description: 'Required without a product' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiProperty({ example: 2 })
  @Type(() => Number)
  // Three outside the Guest house template, and two for the price (checked by the service).
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  quantity!: number;

  @ApiPropertyOptional({ example: 'PCS' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  uom?: string;

  @ApiPropertyOptional({ description: "Defaults to the suggested price (pricing module), else the product's selling price; required without a product" })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  unitPrice?: number;

  @ApiPropertyOptional({ description: 'B2.1c: a free line a pricing rule gives (rate 0); needs the pricing module' })
  @IsOptional()
  @IsBoolean()
  isFree?: boolean;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discountAmount?: number;

  @ApiPropertyOptional({ example: 18, description: "Combined GST % (any notified rate: 0.25, 3, 18, 40, …); defaults to the HSN code's rate (GST setup), else the product's, else 0" })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  gstRate?: number;

  @ApiPropertyOptional({ example: 12, description: "Cess % of the taxable value; only with gstRate (without one, the HSN code's cess applies)" })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(400)
  cessRate?: number;

  @ApiPropertyOptional({ example: 100, description: 'Cess per unit; only with gstRate' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  cessPerUnit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  hsnCode?: string;

  @ApiPropertyOptional({ example: '2026-12-01', description: 'A service over a period: its first day (with serviceEndDate). The revenue is deferred and recognized month by month.' })
  @IsOptional()
  @IsDateString()
  serviceStartDate?: string;

  @ApiPropertyOptional({ example: '2027-11-30', description: "A service over a period: its last day (with serviceStartDate)" })
  @IsOptional()
  @IsDateString()
  serviceEndDate?: string;
}

export class CreateInvoiceDto {
  @CustomFieldsProperty()
  customFields?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  invoiceNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  invoiceDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  salesOrderId?: string;

  @ApiPropertyOptional({ description: 'B3.5c: a delivered delivery note to invoice (its lines as delivered, at its order’s prices); one invoice per note' })
  @IsOptional()
  @IsUUID()
  deliveryNoteId?: string;

  @ApiPropertyOptional({ example: 'USD', description: "The invoice's currency (defaults to the sales order's, else the base currency)" })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional({ example: 83.25, description: "A foreign-currency invoice's rate to the base currency (defaults to the company rate on its date)" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 8 })
  @Min(0.00000001)
  exchangeRate?: number;

  @ApiProperty({ description: 'The customer billed. Leave it out with `walkIn`, which bills the plant\'s walk-in customer.' })
  @ValidateIf((o: CreateInvoiceDto) => !o.walkIn || o.customerId !== undefined)
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional({ description: "A walk-in sale: billed to the plant's walk-in customer (made on first use); `walkInName` is required." })
  @IsOptional()
  @IsBoolean()
  walkIn?: boolean;

  @ApiPropertyOptional({ maxLength: 120, description: "The walk-in buyer's name, printed as the Bill To party (walk-in sales only)." })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  walkInName?: string;

  @ApiPropertyOptional({ maxLength: 20, example: '+91 98765 43210', description: "The walk-in buyer's mobile number, optional (walk-in sales only)." })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  walkInPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({
    description:
      'Optional with `items` or `salesOrderId` (the server works the total out, and refuses a different one). ' +
      'Required for an invoice with neither, which has no lines and no GST (kept for existing clients).',
  })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  totalValue?: number;

  @ApiPropertyOptional({ type: () => [InvoiceItemDto], description: 'The invoice lines; GST and totals are computed by the server' })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => InvoiceItemDto)
  items?: InvoiceItemDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ description: "Payment terms for the schedule; defaults to the customer's, then the company's" })
  @IsOptional()
  @IsUUID()
  paymentTermsTemplateId?: string;

  @ApiPropertyOptional({ enum: ['INVOICE', 'DEBIT_NOTE'], default: 'INVOICE', description: 'DEBIT_NOTE: a further charge on an earlier invoice (needs againstInvoiceId and lines)' })
  @IsOptional()
  @IsIn(['INVOICE', 'DEBIT_NOTE'])
  kind?: 'INVOICE' | 'DEBIT_NOTE';

  @ApiPropertyOptional({ description: 'For a debit note: the invoice it charges on (same customer and shop)' })
  @IsOptional()
  @IsUUID()
  againstInvoiceId?: string;

  @ApiPropertyOptional({
    example: '33',
    description:
      "Place of supply: the GST state code the goods go to (01 to 38, or 97). Defaults to the customer's GSTIN state, else the state in their address, else the shop's own; an invoice for a sales order, or a debit note, takes its order's or invoice's",
  })
  @IsOptional()
  @IsString()
  @MaxLength(2)
  placeOfSupply?: string;

  @ApiPropertyOptional({
    enum: GstInvoiceType,
    description:
      "Export, supply to an SEZ unit or developer (each with IGST, or under the GSTIN's letter of undertaking without it), or deemed export; REGULAR when left out. A debit note takes its invoice's",
  })
  @IsOptional()
  @IsEnum(GstInvoiceType)
  invoiceType?: GstInvoiceType;

  @ApiPropertyOptional({ example: 'US', description: "Exports: the country of destination's ISO 3166 code" })
  @IsOptional()
  @IsString()
  @MaxLength(2)
  exportCountry?: string;

  @ApiPropertyOptional({ example: 'INMAA1', description: 'Exports of goods: the port code (it may be added later)' })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  exportPortCode?: string;

  @ApiPropertyOptional({ example: '1234567', description: 'Exports of goods: the shipping bill number (it may be added later)' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  shippingBillNumber?: string;

  @ApiPropertyOptional({ example: '2026-11-22', description: "Exports of goods: the shipping bill's date ('' for none, as a form sends it)" })
  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== '')
  @IsDateString()
  shippingBillDate?: string;

  @ApiPropertyOptional({ description: 'Go over the customer credit limit (needs accounting:approve)' })
  @IsOptional()
  @IsBoolean()
  overrideCreditLimit?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional({ example: { '9b2f…': '4c1d…' }, description: 'Accounting dimensions (slice 10.1b): { dimensionId: valueId }, put on its income lines' })
  @IsOptional()
  @IsObject()
  dimensions?: Record<string, string>;

  @ApiPropertyOptional({ description: "B2.2: the sales person credited (not a team); the customer's when left out" })
  @IsOptional()
  @IsUUID()
  salesPersonId?: string | null;

  @ApiPropertyOptional({
    description: 'Client-supplied idempotency key (same contract as PO/SO/GR create)',
  })
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}


/** An export's port and shipping bill (and country), added or corrected once customs give them (slice 9.3). */
export class ExportDetailsDto {
  @ApiPropertyOptional({ example: 'US' }) @IsOptional() @IsString() @MaxLength(2) exportCountry?: string;
  @ApiPropertyOptional({ example: 'INMAA1' }) @IsOptional() @IsString() @MaxLength(6) exportPortCode?: string;
  @ApiPropertyOptional({ example: '1234567' }) @IsOptional() @IsString() @MaxLength(20) shippingBillNumber?: string;
  /** '' clears it, as a form sends a field left blank. */
  @ApiPropertyOptional({ example: '2026-11-22' }) @IsOptional() @ValidateIf((_, v: unknown) => v !== '') @IsDateString() shippingBillDate?: string;
}
