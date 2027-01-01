import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

/** How many records one action takes. */
export const MOST_AT_ONCE = 500;
const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class ManyDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MOST_AT_ONCE) @ArrayUnique() @IsUUID(undefined, { each: true }) ids!: string[];
  @ApiPropertyOptional({ nullable: true, description: 'For "give". Null for nobody' }) @ValidateIf((dto: ManyDto & { action: string }, value) => dto.action === 'give' && value !== null) @IsUUID() ownerId?: string | null;
}

export const LEAD_ACTIONS = ['give', 'status', 'label', 'unlabel', 'delete', 'restore'] as const;
export class ManyLeadsDto extends ManyDto {
  @ApiProperty({ enum: LEAD_ACTIONS }) @IsIn(LEAD_ACTIONS) action!: (typeof LEAD_ACTIONS)[number];
  @ApiPropertyOptional({ description: 'For "status"' }) @ValidateIf((dto: ManyLeadsDto) => dto.action === 'status') @IsString() @MaxLength(40) statusKey?: string;
  @ApiPropertyOptional({ description: 'For a status that closes the leads' }) @IsOptional() @Transform(trimmed) @IsString() @MaxLength(500) reason?: string;
  @ApiPropertyOptional({ description: 'For "label" and "unlabel"' }) @ValidateIf((dto: ManyLeadsDto) => dto.action === 'label' || dto.action === 'unlabel') @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(40) label?: string;
  @ApiPropertyOptional({ description: 'For "delete": their open deals go too' }) @IsOptional() @Transform(({ obj }) => obj.withDeals === true) @IsBoolean() withDeals?: boolean;
}

export const DEAL_ACTIONS = ['give', 'delete', 'restore'] as const;
export class ManyDealsDto extends ManyDto {
  @ApiProperty({ enum: DEAL_ACTIONS }) @IsIn(DEAL_ACTIONS) action!: (typeof DEAL_ACTIONS)[number];
}

export class BinPageDto {
  @ApiPropertyOptional({ enum: ['leads', 'deals'] }) @IsOptional() @IsIn(['leads', 'deals']) of?: 'leads' | 'deals';
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) page?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}
export class DeleteLeadDto {
  /** Read as it was sent: implicit conversion would turn "false" into true, and delete the deals. */
  @ApiPropertyOptional({ description: 'Its open deals go too' }) @IsOptional() @Transform(({ obj }) => obj.withDeals === 'true' || obj.withDeals === true) @IsBoolean() withDeals?: boolean;
}
