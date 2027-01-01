import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { CursorPageDto } from '../../../common/dto/cursor-page.dto';
import { InvoiceItemDto } from './create-invoice.dto';

/** A credit note without goods coming back: a price adjustment, a discount after the sale, a correction. */
export class CreateCreditNoteDto {
  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional({ description: "Defaults to the invoice's shop, else the customer's" })
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({ description: 'The invoice it credits; the credit settles that invoice first' })
  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @ApiPropertyOptional({ example: '2026-11-15' })
  @IsOptional()
  @IsDateString()
  creditDate?: string;

  @ApiProperty({ example: 'Price agreed lower after delivery' })
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  remarks?: string;

  @ApiPropertyOptional({ example: { '9b2f…': '4c1d…' }, description: "Accounting dimensions (slice 10.1b): { dimensionId: valueId } for its sales returns line; against an invoice, the invoice's unless given" })
  @IsOptional()
  @IsObject()
  dimensions?: Record<string, string>;

  @ApiProperty({ type: [InvoiceItemDto], description: 'What is credited, with GST worked out as for invoice lines' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => InvoiceItemDto)
  items!: InvoiceItemDto[];

  @ApiPropertyOptional({ description: 'Client-supplied idempotency key (or the X-Idempotency-Key header): a repeat with the same key returns the credit note it made' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  idempotencyKey?: string;
}

export class VoidCreditNoteDto {
  @ApiProperty({ example: 'Raised against the wrong customer' })
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;
}

export class ListCreditNotesDto extends CursorPageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customer_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shop_id?: string;

  @ApiPropertyOptional({ description: 'Credit note number, customer name or invoice number contains (case-insensitive)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
