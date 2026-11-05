import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateClosingDto {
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
  varianceReason?: string;
}

export class RejectClosingDto {
  @ApiProperty()
  @IsString()
  reason!: string;
}
