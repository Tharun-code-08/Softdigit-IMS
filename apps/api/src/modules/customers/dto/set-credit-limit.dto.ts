import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Min, ValidateIf } from 'class-validator';

/** A customer's credit limit (apps plan S13); null removes the limit. */
export class SetCreditLimitDto {
  @ApiProperty({ nullable: true, example: 50000, description: 'Credit limit in the accounting currency, or null for no limit' })
  @ValidateIf((_o, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  creditLimit!: number | null;
}
