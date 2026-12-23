import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';

export class PayRunDto {
  @ApiProperty({ description: 'The net total that was shown and paid out, e.g. "6400.00"', example: '6400.00' })
  @IsString()
  @Matches(/^-?\d{1,12}(\.\d{1,2})?$/, { message: 'expectedNetTotal must be an amount such as 6400.00' })
  expectedNetTotal!: string;

  @ApiProperty({ description: 'The bank transaction or batch reference of the payout', maxLength: 100 })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Enter the payment reference (bank transaction or batch number)' })
  @MaxLength(100)
  paymentReference!: string;

  @ApiProperty({ description: 'The day the money was paid (YYYY-MM-DD), not after today' })
  @IsCalendarDay({ minYear: 2000, message: 'Enter the payment date as a real date (YYYY-MM-DD)' })
  paymentDate!: string;
}
