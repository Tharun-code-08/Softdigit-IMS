import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { CreateSalesQuotationItemDto } from '../../sales-quotations/dto/create-sales-quotation.dto';

const none = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? undefined : typeof value === 'string' ? value.trim() : value);

export class ConvertLeadDto {
  @ApiPropertyOptional({ description: "An existing customer of the lead's shop; without it a new one is made" }) @IsOptional() @IsUUID() customerId?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(none) @IsString() @MaxLength(150) customerName?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(none) @IsString() @MaxLength(20) gstin?: string;
}
class LeadQuotationItemDto extends PickType(CreateSalesQuotationItemDto, ['productId', 'quantity', 'uom', 'unitPrice'] as const) {}
export class LeadQuotationDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() validUntil?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) remarks?: string;
  @ApiProperty({ type: [LeadQuotationItemDto] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => LeadQuotationItemDto) items!: LeadQuotationItemDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) idempotencyKey?: string;
}
