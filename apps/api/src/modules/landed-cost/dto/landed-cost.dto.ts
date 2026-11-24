import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsEnum, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { LandedCostAllocation, LandedCostStatus } from '@prisma/client';

export class LandedCostChargeDto {
  @ApiProperty({ example: 'Freight' })
  @IsString()
  @MaxLength(200)
  description!: string;

  @ApiProperty({ minimum: 0.01 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  /** The account credited (a bank, cash or expense account); left out, Expenses Included In Valuation. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  accountId?: string;
}

export class CreateLandedCostDto {
  @ApiProperty()
  @IsUUID()
  shopId!: string;

  @ApiProperty({ example: '2027-01-14' })
  @IsDateString({ strict: true })
  voucherDate!: string;

  @ApiPropertyOptional({ enum: LandedCostAllocation, default: LandedCostAllocation.VALUE })
  @IsOptional()
  @IsEnum(LandedCostAllocation)
  allocation?: LandedCostAllocation;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  /** Posted goods receipts of the shop. */
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  receiptIds!: string[];

  @ApiProperty({ type: [LandedCostChargeDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => LandedCostChargeDto)
  charges!: LandedCostChargeDto[];
}

/** A draft's details, receipts and charges, replaced as a whole. Its shop stays. */
export class UpdateLandedCostDto extends CreateLandedCostDto {}

export class ListLandedCostsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shop_id?: string;

  @ApiPropertyOptional({ enum: LandedCostStatus })
  @IsOptional()
  @IsEnum(LandedCostStatus)
  status?: LandedCostStatus;
}
