import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';

export enum StocktakeMode { FULL = 'FULL', CYCLE = 'CYCLE', CATEGORY = 'CATEGORY', PRODUCT = 'PRODUCT' }

export class CreateStocktakeDto {
  @ApiPropertyOptional({ enum: StocktakeMode, default: StocktakeMode.FULL })
  @IsOptional()
  @IsEnum(StocktakeMode)
  countType?: StocktakeMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  categoryFilter?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  productIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  assignedCounterIds?: string[];

  @ApiProperty()
  @IsUUID()
  approvalAssigneeId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;
}

export class UpdateStocktakeItemDto {
  /** Left out to change only the other fields (e.g. the serials). */
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  countedQty?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  varianceReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  /** B3.7d: a serialised product's serials, the ones missing (short) or found (over), one per unit of the difference (serials module). */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serialNumbers?: string[];
}

export class RejectStocktakeDto {
  @ApiProperty()
  @IsString()
  reason!: string;
}
