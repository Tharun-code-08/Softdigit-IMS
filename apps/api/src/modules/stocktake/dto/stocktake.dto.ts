import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { MOST_LINES } from '../count-lines';
import { VARIANCE_REASONS, type VarianceReason } from '../stocktake-rules';

export enum StocktakeMode { FULL = 'FULL', CYCLE = 'CYCLE', CATEGORY = 'CATEGORY', PRODUCT = 'PRODUCT', SPOT = 'SPOT' }

const trimmed = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class CreateStocktakeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  /** Left out for the shop the person is working in. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shopId?: string;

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
  @IsDateString()
  scheduledDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;
}

export class StartStocktakeDto {
  /** Leave out the products another count is already counting. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  excludeClashes?: boolean;
}

export class UpdateStocktakeItemDto {
  /** Left out to change only the other fields (e.g. the serials). */
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  // Three outside the Guest house template (checked by the service).
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(999_999_999)
  countedQty?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  varianceReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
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

export class CountedLineDto {
  @ApiProperty()
  @IsUUID()
  itemId!: string;

  /** Left out to send only a note or serials. Decimals are checked for each line, so that one of them does not stop the others. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(999_999_999)
  countedQty?: number;

  @ApiPropertyOptional({ description: 'How long ago it was counted. Left out: just now.' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  secondsAgo?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serialNumbers?: string[];

  @ApiPropertyOptional({ type: [String], description: "The person's own posted goods receipts and issues that were made before this was counted" })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  after?: string[];
}

export class SaveCountedLinesDto {
  @ApiProperty({ type: [CountedLineDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MOST_LINES)
  @ValidateNested({ each: true })
  @Type(() => CountedLineDto)
  lines!: CountedLineDto[];
}

export class SubmitStocktakeDto {
  /** Record every line not yet counted as zero. The screen asks before sending this. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  zeroUncounted?: boolean;
}

export class LineReasonDto {
  @ApiProperty()
  @IsUUID()
  itemId!: string;

  @ApiProperty({ enum: VARIANCE_REASONS })
  @IsIn(VARIANCE_REASONS as unknown as string[])
  reason!: VarianceReason;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ApproveStocktakeDto {
  @ApiPropertyOptional({ type: [LineReasonDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10_000)
  @ValidateNested({ each: true })
  @Type(() => LineReasonDto)
  reasons?: LineReasonDto[];
}

export class RejectStocktakeDto {
  @ApiProperty()
  @trimmed()
  @IsString()
  @IsNotEmpty({ message: 'Say why this count is sent back' })
  @MaxLength(500)
  reason!: string;
}

export class RecountStocktakeDto extends RejectStocktakeDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  itemIds!: string[];
}

export class CancelStocktakeDto {
  @ApiProperty()
  @trimmed()
  @IsString()
  @IsNotEmpty({ message: 'Say why this count is cancelled' })
  @MaxLength(500)
  reason!: string;
}

export class TakeOverStocktakeDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  productIds!: string[];
}

export class StocktakeSettingsDto {
  @ApiProperty()
  @IsNumber()
  @Min(0.001)
  largeUnits!: number;

  @ApiProperty()
  @IsNumber()
  @Min(0.01)
  @Max(100)
  largePercent!: number;

  @ApiProperty()
  @IsNumber()
  @Min(1)
  largeValue!: number;
}
