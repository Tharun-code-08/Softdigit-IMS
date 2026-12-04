import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateClosingDto {
  @ApiPropertyOptional({ description: "The shop whose day to close; defaults to the user's own shop." })
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({ description: 'Store day to close; defaults to today.' })
  @IsOptional()
  @IsDateString()
  closingDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  openingCash?: number;
}

export class SubmitClosingDto {
  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  actualCash!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  varianceReason?: string;
}

export class RejectClosingDto {
  @ApiProperty()
  @IsString()
  reason!: string;
}
