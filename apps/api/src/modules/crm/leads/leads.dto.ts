import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { CrmChannel, CrmPurpose } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyIsNone = ({ value }: { value: unknown }) => (typeof value === 'string' && value.trim() === '' ? null : typeof value === 'string' ? value.trim() : value);
const capital = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() || null : value);
const yes = ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1';

export class AgreedDto {
  @ApiProperty({ enum: CrmChannel }) @IsEnum(CrmChannel) channel!: CrmChannel;
  @ApiProperty({ enum: CrmPurpose }) @IsEnum(CrmPurpose) purpose!: CrmPurpose;
}

export class CreateLeadDto {
  @ApiProperty() @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(150) name!: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(30) phone?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @ValidateIf((_, value) => value !== null) @IsEmail() @MaxLength(254) email?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(150) organisation?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Of the company. Saved also when it does not pass the GSTIN check, which marks the lead' }) @IsOptional() @Transform(capital) @IsString() @MaxLength(20) gstin?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(100) city?: string | null;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(2000) need?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(100) productGroup?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(60) quantity?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1e13) budget?: number | null;
  @ApiPropertyOptional({ nullable: true, example: '2027-01-15' }) @IsOptional() @Transform(emptyIsNone) @ValidateIf((_, value) => value !== null) @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString() neededBy?: string | null;
  @ApiPropertyOptional({ description: "Answers to the setup's own questions and fields, by key" }) @IsOptional() @IsObject() answers?: Record<string, unknown>;
  @ApiProperty({ description: 'Key of a source that is on' }) @IsString() @MaxLength(40) sourceKey!: string;
  @ApiPropertyOptional({ nullable: true, description: 'Null puts it in the company list (needs crm_lead:company)' }) @IsOptional() @IsUUID() shopId?: string | null;
  @ApiPropertyOptional({ description: 'For a person who is known already: their record is used as it is, and what is typed here about them is not' }) @IsOptional() @IsUUID() contactId?: string;
  @ApiPropertyOptional({ description: '"me", "rule" (the default) or a person' }) @IsOptional() @Matches(/^(me|rule|[0-9a-f-]{36})$/i) owner?: string;
  @ApiPropertyOptional({ type: [AgreedDto], description: 'What the person agreed to' }) @IsOptional() @IsArray() @ArrayMaxSize(15) @ValidateNested({ each: true }) @Type(() => AgreedDto) agreed?: AgreedDto[];
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateString() followUpAt?: string | null;
}

export class ChangeLeadDto extends PartialType(OmitType(CreateLeadDto, ['contactId', 'sourceKey', 'shopId', 'owner', 'agreed', 'followUpAt'] as const)) {}

export class CheckPersonDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(254) email?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() shopId?: string;
}

export const LEAD_VIEWS = ['all', 'mine', 'unassigned', 'today', 'overdue'] as const;
export class LeadFilterDto {
  @ApiPropertyOptional({ enum: LEAD_VIEWS }) @IsOptional() @IsIn(LEAD_VIEWS) view?: (typeof LEAD_VIEWS)[number];
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) source?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() ownerId?: string;
  @ApiPropertyOptional({ description: 'A shop, or "none" for the company list' }) @IsOptional() @Matches(/^(none|[0-9a-f-]{36})$/i) shopId?: string;
  @ApiPropertyOptional({ description: 'Also converted and closed leads' }) @IsOptional() @Transform(yes) @IsBoolean() closed?: boolean;
  @ApiPropertyOptional({ enum: ['HOT', 'WARM', 'COLD'] }) @IsOptional() @IsIn(['HOT', 'WARM', 'COLD']) temperature?: 'HOT' | 'WARM' | 'COLD';
  @ApiPropertyOptional({ description: 'Only those to verify by call' }) @IsOptional() @Transform(yes) @IsBoolean() verify?: boolean;
  @ApiPropertyOptional({ description: 'What `min` and `max` are about: budget, needed_by, created, or a number, money, date or worked-out field' }) @IsOptional() @IsString() @MaxLength(40) by?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) min?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(20) max?: string;
  @ApiPropertyOptional({ description: 'Sort by one of the same' }) @IsOptional() @IsString() @MaxLength(40) sort?: string;
  @ApiPropertyOptional({ enum: ['asc', 'desc'] }) @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
}
export class LeadListDto extends LeadFilterDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class GiveLeadDto {
  @ApiPropertyOptional({ nullable: true, description: 'Null for nobody' }) @ValidateIf((_, value) => value !== null) @IsUUID() ownerId!: string | null;
}
export class GiveShopDto {
  @ApiProperty() @IsUUID() shopId!: string;
}
export class SetStatusDto {
  @ApiProperty() @IsString() @MaxLength(40) statusKey!: string;
  @ApiPropertyOptional({ description: 'Needed when the status closes the lead' }) @IsOptional() @Transform(trimmed) @IsString() @MaxLength(500) reason?: string;
}
export class LabelLeadDto {
  @ApiProperty() @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(40) label!: string;
  @ApiPropertyOptional({ description: 'True takes it off' }) @IsOptional() @IsBoolean() off?: boolean;
}
export class PermissionDto {
  @ApiProperty({ type: [AgreedDto] }) @IsArray() @ArrayMaxSize(15) @ValidateNested({ each: true }) @Type(() => AgreedDto) agreed!: AgreedDto[];
  @ApiProperty({ description: 'False when the person wants no more' }) @IsBoolean() given!: boolean;
  @ApiPropertyOptional({ description: 'How they said it' }) @IsOptional() @Transform(trimmed) @IsString() @MaxLength(500) proof?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateString() validUntil?: string | null;
}
export class MergePeopleDto {
  @ApiProperty({ description: 'The contact that stays' }) @IsUUID() keepId!: string;
  @ApiProperty({ description: 'The contact that is folded into it' }) @IsUUID() otherId!: string;
}
