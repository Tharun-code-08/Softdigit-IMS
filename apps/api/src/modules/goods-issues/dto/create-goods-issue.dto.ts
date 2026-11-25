import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { CustomFieldsProperty } from '../../../common/config/custom-field-values';

class Line {
  @ApiProperty()
  @IsUUID()
  productId!: string;

  @ApiProperty()
  @Type(() => Number)
  @Min(0.0001)
  quantity!: number;

  @ApiProperty()
  @IsString()
  uom!: string;

  /** B3.7d: a serialised product's serials, one per unit (serials module). */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serialNumbers?: string[];
}

export class CreateGoodsIssueDto {
  @CustomFieldsProperty()
  customFields?: Record<string, unknown>;

  @ApiProperty()
  @IsDateString()
  giDate!: string;

  @ApiProperty()
  @IsUUID()
  shopId!: string;

  @ApiPropertyOptional({ enum: ['Sales Order', 'Production', 'Maintenance', 'Transfer', 'Damage', 'Others'] })
  @IsOptional()
  @IsString()
  issueType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  otherReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  issueReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiProperty({ type: [Line] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => Line)
  items!: Line[];

  @ApiPropertyOptional({ description: 'Client-supplied idempotency key (same contract as GR/stock transfer create; the X-Idempotency-Key header also works)' })
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}
