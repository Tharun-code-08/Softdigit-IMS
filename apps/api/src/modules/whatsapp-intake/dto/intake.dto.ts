import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { WhatsAppIntakeDocType, WhatsAppIntakeSenderKind } from '@prisma/client';

const TYPES = Object.values(WhatsAppIntakeDocType);

export class InboxQueryDto {
  @ApiPropertyOptional({ description: 'Comma-separated statuses, e.g. NEEDS_REVIEW,AWAITING_CONFIRMATION' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  status?: string;

  @ApiPropertyOptional({ description: 'Only documents changed after this time (ISO), for the live feed' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  since?: string;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class ManualChoicesDto {
  @IsOptional() @IsUUID() supplierId?: string | null;
  @IsOptional() @IsUUID() customerId?: string | null;
  @IsOptional() @IsUUID() invoiceId?: string | null;
  @IsOptional() @IsUUID() storageLocationId?: string | null;
  /** By line: a product id, or null for none (anything else is dropped by the service). */
  @IsOptional() @IsArray() @ArrayMaxSize(200) lineProducts?: Array<string | null>;
  @IsOptional() @IsBoolean() createNew?: boolean;
  @IsOptional() @IsBoolean() newSupplier?: boolean;
  /** By line: add the product with the bill. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) newProducts?: boolean[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) linePacks?: Array<number | null>;
  @IsOptional() @IsBoolean() noInvoiceNumber?: boolean;
  @IsOptional() @IsBoolean() acceptTotals?: boolean;
}

export class CorrectIntakeDocumentDto {
  @ApiPropertyOptional({ enum: TYPES, description: 'Set or change the type; the document is read again' })
  @IsOptional()
  @IsIn(TYPES)
  docType?: WhatsAppIntakeDocType;

  @ApiPropertyOptional({ description: 'The corrected data, in the same shape the reading returned (checked against its schema)' })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;

  @ApiPropertyOptional({ type: ManualChoicesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ManualChoicesDto)
  manual?: ManualChoicesDto;
}

export class RejectIntakeDocumentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class UpdateIntakeSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() allowCustomers?: boolean;
  @ApiPropertyOptional({ enum: TYPES, isArray: true, description: 'Types applied without asking when nothing needs checking (default none)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsIn(TYPES, { each: true })
  autoConfirmTypes?: WhatsAppIntakeDocType[];
}

export class CreateIntakeSenderDto {
  @ApiProperty({ example: '+91 98765 43210' })
  @IsString()
  @MaxLength(30)
  phoneNumber!: string;

  @ApiProperty({ enum: Object.values(WhatsAppIntakeSenderKind) })
  @IsIn(Object.values(WhatsAppIntakeSenderKind))
  kind!: WhatsAppIntakeSenderKind;

  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsUUID() customerId?: string;
  @IsOptional() @IsString() @MaxLength(100) label?: string;
}
