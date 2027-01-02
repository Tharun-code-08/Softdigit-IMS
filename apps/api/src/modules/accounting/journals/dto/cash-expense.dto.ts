import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { CursorPageDto } from '../../../../common/dto/cursor-page.dto';

export class CreateCashExpenseDto {
  @ApiProperty({ description: 'The shop that paid' })
  @IsUUID()
  shopId!: string;

  @ApiProperty({ description: 'The expense account it is charged to, one of GET /supplier-bills/accounts with rootType EXPENSE' })
  @IsUUID()
  accountId!: string;

  @ApiProperty({ example: 250 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(999_999_999_999)
  amount!: number;

  @ApiProperty({ example: 'Cash', description: "How it was paid: the name of one of the books' modes of payment. The money leaves the account of that mode" })
  @IsString()
  @Matches(/\S/, { message: 'Choose how it was paid' })
  @MaxLength(100)
  method!: string;

  @ApiPropertyOptional({ example: '2027-01-03', description: "Defaults to today in the company's time zone; never later than that" })
  @IsOptional()
  @IsISO8601({ strict: true })
  date?: string;

  @ApiProperty({ example: 'Tea and snacks' })
  @IsString()
  @Matches(/\S/, { message: 'Say what it was for' })
  @MaxLength(300)
  note!: string;

  @ApiPropertyOptional({ description: 'The number on the bill' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @ApiPropertyOptional({ description: 'Who approves it, when the amount reaches the approval limit of journal entries' })
  @IsOptional()
  @IsUUID()
  approverId?: string;
}

export class ListCashExpensesDto extends CursorPageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shop_id?: string;

  @ApiPropertyOptional({ example: '2027-01-01' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({ example: '2027-01-31' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}
