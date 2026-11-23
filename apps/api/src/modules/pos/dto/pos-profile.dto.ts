import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { PosReceiptFormat } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';

/** B4a: a till's settings. */
export class CreatePosProfileDto {
  @ApiProperty({ example: 'Counter 1' }) @IsString() @Length(1, 80) name!: string;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiPropertyOptional({ description: "Sells from this price list in place of the shop's" }) @IsOptional() @IsUUID() priceListId?: string | null;
  @ApiPropertyOptional({ description: 'Payment methods the till takes (mode of payment names once the books are active); empty is the standard set', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  paymentMethods?: string[];
  @ApiPropertyOptional({ description: "A sale with no customer chosen is for this customer; empty is the shop's walk-in customer" }) @IsOptional() @IsUUID() defaultCustomerId?: string | null;
  @ApiPropertyOptional({ enum: PosReceiptFormat }) @IsOptional() @IsEnum(PosReceiptFormat) receiptFormat?: PosReceiptFormat;
  @ApiPropertyOptional({ description: 'Printed at the foot of each receipt' }) @IsOptional() @IsString() @MaxLength(300) receiptFooter?: string | null;
  @ApiPropertyOptional({ description: 'The till opens on this profile (one per shop)' }) @IsOptional() @IsBoolean() isDefault?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ description: 'B4b: a sale needs an open shift on this till' }) @IsOptional() @IsBoolean() requiresShift?: boolean;
}
export class UpdatePosProfileDto extends PartialType(CreatePosProfileDto) {}
