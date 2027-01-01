import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { AgreedDto } from '../leads/leads.dto';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyIsNone = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const capital = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value);

export class AddPersonDto {
  @ApiProperty() @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(150) name!: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(30) phone?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @ValidateIf((_, value) => value !== null) @IsEmail() @MaxLength(254) email?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(100) city?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'The company by name; made when the shop has none of this name' }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(150) organisation?: string | null;
  @ApiPropertyOptional({ description: 'The company itself, in place of its name' }) @IsOptional() @IsUUID() organisationId?: string;
  @ApiPropertyOptional({ nullable: true, description: 'MM-DD, or YYYY-MM-DD when the year is known' }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(10) birthday?: string | null;
  @ApiPropertyOptional({ description: "Answers to the shop's own fields, by their key; null clears one" }) @IsOptional() @IsObject() answers?: Record<string, unknown>;
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiPropertyOptional({ type: [AgreedDto], description: 'What the person agreed to' }) @IsOptional() @IsArray() @ArrayMaxSize(15) @ValidateNested({ each: true }) @Type(() => AgreedDto) agreed?: AgreedDto[];
}
export class ChangePersonDto extends PartialType(OmitType(AddPersonDto, ['organisationId', 'shopId', 'agreed'] as const)) {}

export class AddOrganisationDto {
  @ApiProperty() @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(150) name!: string;
  @ApiPropertyOptional({ nullable: true, description: 'Saved also when it does not pass the GSTIN check, which marks the company' }) @IsOptional() @Transform(capital) @IsString() @MaxLength(20) gstin?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(100) city?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'The company it is a part of' }) @IsOptional() @IsUUID() parentId?: string | null;
  @ApiPropertyOptional({ description: "Answers to the shop's own fields, by their key; null clears one" }) @IsOptional() @IsObject() answers?: Record<string, unknown>;
  @ApiProperty() @IsUUID() shopId!: string;
}
export class ChangeOrganisationDto extends PartialType(OmitType(AddOrganisationDto, ['shopId'] as const)) {}

export class MergeOrganisationsDto {
  @ApiProperty({ description: 'The company that stays' }) @IsUUID() keepId!: string;
  @ApiProperty({ description: 'The company that is folded into it' }) @IsUUID() otherId!: string;
}
export const DUPLICATES_OF = ['people', 'organisations'] as const;
export class DuplicatesDto {
  @ApiPropertyOptional({ enum: DUPLICATES_OF }) @IsOptional() @IsIn(DUPLICATES_OF) of?: (typeof DUPLICATES_OF)[number];
}
export class NotSameDto extends DuplicatesDto {
  @ApiProperty() @IsUUID() aId!: string;
  @ApiProperty() @IsUUID() bId!: string;
}
