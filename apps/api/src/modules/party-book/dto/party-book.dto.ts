import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsOptional, IsString, Length, MaxLength } from 'class-validator';

/** B2.3a: another address of a customer or supplier. */
export class CreatePartyAddressDto {
  @ApiProperty({ example: 'Warehouse' }) @IsString() @Length(1, 80) label!: string;
  @ApiPropertyOptional({ description: 'Bills can be addressed here' }) @IsOptional() @IsBoolean() isBilling?: boolean;
  @ApiPropertyOptional({ description: 'Goods can be shipped here (the default)' }) @IsOptional() @IsBoolean() isShipping?: boolean;
  @ApiPropertyOptional({ description: 'Shipments go here unless another is chosen (one per party)' }) @IsOptional() @IsBoolean() isDefaultShipping?: boolean;
  @ApiProperty() @IsString() @Length(1, 200) line1!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) line2?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) city?: string | null;
  @ApiPropertyOptional({ description: 'State (as on the party: name or GST state code)' }) @IsOptional() @IsString() @MaxLength(100) state?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) postalCode?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) country?: string | null;
  @ApiPropertyOptional({ description: 'The GSTIN registered at this address' }) @IsOptional() @IsString() @MaxLength(20) gstin?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) phone?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UpdatePartyAddressDto extends PartialType(CreatePartyAddressDto) {}

/** B2.3a: a person to talk to at a customer or supplier. */
export class CreatePartyContactDto {
  @ApiProperty({ example: 'Priya Nair' }) @IsString() @Length(1, 120) name!: string;
  @ApiPropertyOptional({ example: 'Purchase manager' }) @IsOptional() @IsString() @MaxLength(100) designation?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) phone?: string | null;
  @ApiPropertyOptional({ description: 'The one to reach first (one per party)' }) @IsOptional() @IsBoolean() isPrimary?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UpdatePartyContactDto extends PartialType(CreatePartyContactDto) {}
