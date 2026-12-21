import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

export class PayRunDto {
  @ApiProperty({ description: 'The bank transaction or batch reference of the payout', maxLength: 100 })
  @IsString()
  @MaxLength(100)
  paymentReference!: string;
}
