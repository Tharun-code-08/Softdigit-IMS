import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { GlPartyType, ModeOfPaymentType, PaymentAllocationDocType, PaymentTermsDueBasis } from '@prisma/client';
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class TermsItemDto {
  @ApiPropertyOptional({ example: 'Advance' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  description?: string;

  @ApiProperty({ example: 100, description: 'Share of the total, in percent' })
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  @Max(100)
  portionPercent!: number;

  @ApiPropertyOptional({ enum: PaymentTermsDueBasis, default: 'DAYS_AFTER_DOCUMENT' })
  @IsOptional()
  @IsEnum(PaymentTermsDueBasis)
  dueBasis?: PaymentTermsDueBasis;

  @ApiProperty({ example: 30 })
  @IsInt()
  @Min(0)
  @Max(3650)
  creditDays!: number;
}

export class SaveTermsDto {
  @ApiProperty({ example: 'Net 30' })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({ type: [TermsItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(24)
  @ValidateNested({ each: true })
  @Type(() => TermsItemDto)
  items!: TermsItemDto[];
}

export class PreviewTermsDto {
  @ApiProperty({ example: '2026-11-15' })
  @IsISO8601({ strict: true })
  documentDate!: string;

  @ApiProperty({ example: 11800 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount!: number;
}

export class AssignTermsDto {
  @ApiProperty({ enum: [GlPartyType.CUSTOMER, GlPartyType.SUPPLIER] })
  @IsIn([GlPartyType.CUSTOMER, GlPartyType.SUPPLIER])
  partyType!: GlPartyType;

  @ApiProperty()
  @IsUUID()
  partyId!: string;

  @ApiProperty({ nullable: true, description: 'null removes the default, so the company default applies' })
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  paymentTermsTemplateId!: string | null;
}

export class ListAssignmentsDto {
  @ApiPropertyOptional({ enum: [GlPartyType.CUSTOMER, GlPartyType.SUPPLIER] })
  @IsOptional()
  @IsIn([GlPartyType.CUSTOMER, GlPartyType.SUPPLIER])
  partyType?: GlPartyType;
}

export class ScheduleQueryDto {
  @ApiProperty({ enum: PaymentAllocationDocType })
  @IsEnum(PaymentAllocationDocType)
  documentType!: PaymentAllocationDocType;

  @ApiProperty()
  @IsUUID()
  documentId!: string;
}

export class SaveModeOfPaymentDto {
  @ApiProperty({ example: 'UPI', description: 'As typed in the method of receipts and payments (matched ignoring case)' })
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name!: string;

  @ApiProperty({ enum: ModeOfPaymentType })
  @IsEnum(ModeOfPaymentType)
  type!: ModeOfPaymentType;

  @ApiPropertyOptional({ nullable: true, description: 'The cash or bank account it moves money through' })
  @ValidateIf((_, v) => v !== null && v !== undefined)
  @IsUUID()
  accountId?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
