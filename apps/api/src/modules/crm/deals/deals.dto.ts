import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CrmDealRole } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const MOST_MONEY = 1_000_000_000_000;

export class DealItemDto {
  @ApiProperty() @IsUUID() productId!: string;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(1_000_000_000) quantity!: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MOST_MONEY) price?: number | null;
}

export class ChangeDealDto {
  @ApiPropertyOptional() @ValidateIf((_, value) => value !== undefined) @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(MOST_MONEY) value?: number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateString({ strict: true }) expectedOn?: string | null;
  @ApiPropertyOptional({ description: "Answers to the shop's own fields of a deal, by their key; null clears one" }) @IsOptional() @IsObject() answers?: Record<string, unknown>;
  @ApiPropertyOptional({ type: [DealItemDto] }) @ValidateIf((_, value) => value !== undefined) @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => DealItemDto) items?: DealItemDto[];
}

export class CreateDealDto extends ChangeDealDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) pipelineKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() ownerId?: string;
}

export class DealPriceLineDto {
  @ApiProperty() @IsUUID() productId!: string;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(1_000_000_000) quantity!: number;
}
export class DealPricesDto {
  @ApiProperty() @IsUUID() shopId!: string;
  @ApiProperty({ description: 'The person the deal is for: their customer may have a price list' }) @IsUUID() contactId!: string;
  @ApiProperty({ type: [DealPriceLineDto] }) @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => DealPriceLineDto) items!: DealPriceLineDto[];
}

export class QuoteDealDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString({ strict: true }) validUntil?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(1000) remarks?: string;
}

export class MoveDealDto {
  @ApiProperty() @IsString() @MaxLength(40) stageKey!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) lostReason?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(500) lostNote?: string;
}

export class GiveDealDto {
  @ApiPropertyOptional({ nullable: true, description: 'Null for nobody' }) @ValidateIf((_, value) => value !== null) @IsUUID() ownerId!: string | null;
}

export class DealContactDto {
  @ApiProperty({ enum: CrmDealRole }) @IsEnum(CrmDealRole) role!: CrmDealRole;
}

export class DealFilterDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) pipeline?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() ownerId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() shopId?: string;
}

export class DealListDto extends DealFilterDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) stage?: string;
  @ApiPropertyOptional({ description: 'Also won and lost deals' }) @IsOptional() @Transform(({ value }) => value === true || value === 'true' || value === '1') @IsBoolean() closed?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
