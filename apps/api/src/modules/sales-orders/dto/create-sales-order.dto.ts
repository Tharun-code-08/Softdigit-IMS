import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GstSupplyType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CustomFieldsProperty } from '../../../common/config/custom-field-values';

export class CreateSalesOrderItemDto {
  @ApiProperty()
  @IsUUID()
  productId!: string;

  @ApiProperty()
  @Type(() => Number)
  @Min(0.0001)
  quantity!: number;

  @ApiPropertyOptional({ default: 'UNIT' })
  @IsOptional()
  @IsString()
  uom?: string;

  @ApiProperty()
  @Type(() => Number)
  @Min(0)
  unitPrice!: number;

  @ApiPropertyOptional({ description: 'Per-line discount amount (in line currency)' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  discountAmount?: number;

  @ApiPropertyOptional({ description: 'Tax rate as a decimal (e.g. 0.18 for 18%)' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  taxRate?: number;

  @ApiPropertyOptional({ description: 'CGST rate as percent (e.g. 9 for 9%)' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  cgstRate?: number;

  @ApiPropertyOptional({ description: 'SGST rate as percent (e.g. 9 for 9%)' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  sgstRate?: number;

  @ApiPropertyOptional({ description: 'IGST rate as percent (e.g. 18 for 18%)' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  igstRate?: number;

  @ApiPropertyOptional({ description: 'Cess as a percent of the taxable value (e.g. 12)' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  @Max(400)
  cessRate?: number;

  @ApiPropertyOptional({ description: 'Cess per unit of quantity' })
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  cessPerUnit?: number;

  @ApiPropertyOptional({ description: 'B2.1c: a free line a pricing rule gives (rate 0); needs the pricing module' })
  @IsOptional()
  @IsBoolean()
  isFree?: boolean;
}

export class CreateSalesOrderDto {
  @CustomFieldsProperty()
  customFields?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  orderDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  expectedDate?: string;

  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional({ description: "B2.2: the sales person credited (not a team); the customer's when left out" })
  @IsOptional()
  @IsUUID()
  salesPersonId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional({ default: 'USD' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    description: 'Snapshot FX rate vs the shop functional currency at create time',
  })
  @IsOptional()
  @Type(() => Number)
  fxRateUsed?: number;

  @ApiPropertyOptional({ enum: GstSupplyType, description: 'Derived from the place of supply when omitted; with a place of supply, must agree with it' })
  @IsOptional()
  @IsEnum(GstSupplyType)
  gstSupplyType?: GstSupplyType;

  @ApiPropertyOptional({
    example: '33',
    description:
      "Place of supply: the GST state code the goods go to (01 to 38, or 97). Defaults to the customer's GSTIN state, else the state in their address, else the shop's own",
  })
  @IsOptional()
  @IsString()
  @MaxLength(2)
  placeOfSupply?: string;

  @ApiProperty({ type: [CreateSalesOrderItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateSalesOrderItemDto)
  items!: CreateSalesOrderItemDto[];

  @ApiPropertyOptional({ description: 'Client-supplied idempotency key (same contract as PO create)' })
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

