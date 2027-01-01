import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';

export class CreateCustomerRefundDto {
  @ApiProperty()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  /** How the money went back: CASH (default), UPI, BANK, or one of the company's modes of payment. */
  @ApiPropertyOptional({ default: 'CASH' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  method?: string;

  /** The till shift the cash came out of, when more than one is open. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  posShiftId?: string;
}
