import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsNumber,
  IsString,
  IsNotEmpty,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/**
 * A service sold at the till (fitting, repair, labour): no product and no stock, priced and taxed as typed.
 * The price is on the same basis as the till's product prices (GST included under MRP pricing).
 */
export class PosServiceLineDto {
  @ApiProperty({ description: 'What the service is, as it prints on the bill' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  description!: string;

  @ApiProperty({ description: 'Price for one unit of the service' })
  @Type(() => Number)
  @Min(0)
  unitPrice!: number;

  @ApiPropertyOptional({ description: 'Combined GST % (e.g. 18); 0 when omitted' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  @Max(100)
  gstRate?: number;

  @ApiPropertyOptional({ description: 'SAC or HSN code' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  hsnCode?: string;

  @ApiPropertyOptional({ description: 'Unit the quantity is in (e.g. NOS, HRS); NOS when omitted' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  uom?: string;
}

export class PosSaleLineDto {
  @ApiPropertyOptional({ description: 'The product sold; omit for a service line' })
  @ValidateIf((line: PosSaleLineDto) => !line.service)
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional({ type: PosServiceLineDto, description: 'A service line (no product, no stock) with its own text, price and GST' })
  @IsOptional()
  @ValidateNested()
  @Type(() => PosServiceLineDto)
  service?: PosServiceLineDto;

  @ApiProperty()
  @Type(() => Number)
  @Min(0.0001)
  quantity!: number;

  @ApiPropertyOptional({ description: 'Discount amount for this line; price and GST are server-derived.' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  discountAmount?: number;

  @ApiPropertyOptional({ description: "B3.1c-3: the unit the quantity is in (one of the product's units); empty is its stock unit" })
  @IsOptional()
  @IsString()
  uom?: string;

  @ApiPropertyOptional({ description: 'B2.1c: a free line a pricing rule gives (no charge); needs the pricing module' })
  @IsOptional()
  @IsBoolean()
  isFree?: boolean;

  /** B3.7b: a serialised product's serials, one per unit sold (serials module). */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serialNumbers?: string[];
}

export class PosPaymentDto {
  @ApiProperty({ description: 'Configured payment method, e.g. CASH, UPI, CARD.' })
  @IsString()
  method!: string;

  @ApiProperty()
  @Type(() => Number)
  @Min(0.01)
  amount!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reference?: string;
}

export class CompletePosSaleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({ description: "B4a: the till's profile (its price list, payment methods and default customer)" })
  @IsOptional()
  @IsUUID()
  posProfileId?: string;

  @ApiPropertyOptional({ description: "Omit for the till profile's default customer, else the shop walk-in customer." })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ description: "Sell to the shop's walk-in customer even when the till has another default customer. A sale needs `walkInName` (optional on the Guest house template); a preview does not." })
  @IsOptional()
  @IsBoolean()
  walkIn?: boolean;

  @ApiPropertyOptional({ maxLength: 120, description: "The walk-in buyer's name, printed on the bill (walk-in sales only)." })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  walkInName?: string;

  @ApiPropertyOptional({ maxLength: 20, description: "The walk-in buyer's mobile number, optional (walk-in sales only)." })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  walkInPhone?: string;

  @ApiPropertyOptional({ description: 'What the buyer handed over (at least the total), printed on the bill with the change given back.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amountReceived?: number;

  @ApiProperty({ type: [PosSaleLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PosSaleLineDto)
  lines!: PosSaleLineDto[];

  @ApiProperty({ type: [PosPaymentDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PosPaymentDto)
  payments!: PosPaymentDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional({ description: 'Retries with this key return the original sale.' })
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

/** A sale to work out before taking payment (mobile 3.1, A15): the sale without its payments. */
export class PreviewPosSaleDto extends OmitType(CompletePosSaleDto, ['payments', 'idempotencyKey'] as const) {}
