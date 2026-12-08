import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentAllocationDocType, PaymentEntryStatus, PaymentEntryType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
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

export class PaymentAllocationDto {
  @ApiProperty({ enum: PaymentAllocationDocType })
  @IsEnum(PaymentAllocationDocType)
  documentType!: PaymentAllocationDocType;

  @ApiProperty()
  @IsUUID()
  documentId!: string;

  @ApiProperty({ example: 2500 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;
}

export class CreatePaymentEntryDto {
  @ApiProperty({ enum: PaymentEntryType, description: 'RECEIVE from a customer, or PAY a supplier' })
  @IsEnum(PaymentEntryType)
  paymentType!: PaymentEntryType;

  @ApiProperty({ description: 'The customer (RECEIVE) or supplier (PAY)' })
  @IsUUID()
  partyId!: string;

  @ApiPropertyOptional({ description: "Defaults to the customer's shop (RECEIVE) or your shop (PAY)" })
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({ example: '2026-11-15', description: 'Defaults to today' })
  @IsOptional()
  @IsISO8601({ strict: true })
  postingDate?: string;

  @ApiProperty({ example: 'Bank transfer', description: 'cash, bank transfer, cheque, UPI, card…' })
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  method!: string;

  @ApiPropertyOptional({ description: 'The cash or bank account; defaults to Cash for cash, else the first bank account' })
  @IsOptional()
  @IsUUID()
  accountId?: string;

  @ApiProperty({ example: 10000, description: "What the party's account is settled by; with TDS the bank pays out this less the TDS" })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @ApiPropertyOptional({ description: "PAY: the TDS section an advance deducts under; defaults to the supplier's" })
  @IsOptional()
  @IsUUID()
  tdsSectionId?: string;

  @ApiPropertyOptional({ description: 'PAY: deduct no TDS on this payment' })
  @IsOptional()
  @IsBoolean()
  skipTds?: boolean;

  @ApiPropertyOptional({ example: 50000, description: 'PAY: the amount TDS is worked out on; defaults to the part not allocated to bills (the advance)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  tdsBase?: number;

  @ApiPropertyOptional({ description: 'Cheque number, UTR or other reference' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  remarks?: string;

  @ApiPropertyOptional({ type: [PaymentAllocationDto], description: 'Invoices or bills it settles now; the rest is an advance' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PaymentAllocationDto)
  allocations?: PaymentAllocationDto[];

  @ApiPropertyOptional({ description: 'Required when the amount reaches the payment approval threshold' })
  @IsOptional()
  @IsUUID()
  approverId?: string;
}

export class AllocatePaymentEntryDto {
  @ApiProperty({ type: [PaymentAllocationDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PaymentAllocationDto)
  allocations!: PaymentAllocationDto[];
}

export class ReasonDto {
  @ApiProperty({ example: 'Allocated to the wrong invoice' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

export class ListPaymentEntriesDto {
  @ApiPropertyOptional({ enum: PaymentEntryType })
  @IsOptional()
  @IsEnum(PaymentEntryType)
  paymentType?: PaymentEntryType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  partyId?: string;

  @ApiPropertyOptional({ enum: PaymentEntryStatus })
  @IsOptional()
  @IsEnum(PaymentEntryStatus)
  status?: PaymentEntryStatus;

  @ApiPropertyOptional({ default: 50, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  take?: number;

  @ApiPropertyOptional({ description: 'Page number. When sent, the reply is { rows, pagination } instead of a plain list.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 50, maximum: 200, description: 'Rows per page (with page).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ description: 'Only posted entries with money left to allocate (with page).' })
  @IsOptional()
  @IsIn(['true', 'false'])
  unallocated?: 'true' | 'false';

  @ApiPropertyOptional({ description: 'Search text (with page).' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class OutstandingQueryDto {
  @ApiProperty({ enum: PaymentEntryType })
  @IsEnum(PaymentEntryType)
  paymentType!: PaymentEntryType;

  @ApiProperty()
  @IsUUID()
  partyId!: string;
}
