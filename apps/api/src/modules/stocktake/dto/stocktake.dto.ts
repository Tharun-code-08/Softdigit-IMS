import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsEnum, IsOptional, IsString, IsUUID, Min } from 'class-validator';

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
  @ApiProperty()
  @Type(() => Number)
  @Min(0)
  countedQty!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  varianceReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;
}

export class RejectStocktakeDto {
  @ApiProperty()
  @IsString()
  reason!: string;
}
