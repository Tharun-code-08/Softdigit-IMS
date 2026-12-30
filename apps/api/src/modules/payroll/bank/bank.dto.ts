import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../../hr-setup/hr-setup.dto';

const MOST_PEOPLE = 2_000;
const AGAIN = { message: 'Load the page again.' };
const WHO = { message: 'Choose who is to be paid.' };
const sameId = (id: unknown) => (typeof id === 'string' ? id.toLowerCase() : id);
const Upper = () => TidyText();

export class SaveBankConnectionDto {
  @ApiProperty({ description: 'The code of a bank that is ready', example: 'ICICI' })
  @IsString(AGAIN)
  @MaxLength(20, AGAIN)
  bank!: string;

  @ApiPropertyOptional({ description: 'The account that pays. Left out: it stays', example: '001234567890' })
  @IsOptional()
  @Upper()
  @Matches(/^\d{6,20}$/, { message: 'The account number has 6 to 20 digits.' })
  account?: string;

  @ApiProperty({ example: 'ICIC0000123' })
  @Upper()
  @Matches(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, { message: 'An IFSC is 11 signs like ICIC0000123.' })
  ifsc!: string;

  @ApiProperty({ description: 'The most that may go to the bank in one month', example: '500000.00' })
  @Matches(/^\d{1,10}(\.\d{1,2})?$/, { message: 'Type the limit as a number, like 500000.' })
  monthlyLimit!: string;

  @ApiProperty({ description: 'False: nothing is sent' })
  @IsBoolean(AGAIN)
  isOn!: boolean;
}

class PaymentToSendDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, AGAIN)
  id!: string;

  @ApiProperty({ format: 'uuid', description: 'The bank account that was shown as the one of today' })
  @IsUUID(undefined, AGAIN)
  bankAccountId!: string;
}

export class ReleaseToBankDto {
  @ApiProperty({ type: [PaymentToSendDto], maxItems: MOST_PEOPLE })
  @IsArray(WHO)
  @ArrayMinSize(1, WHO)
  @ArrayMaxSize(MOST_PEOPLE, { message: `Choose at most ${MOST_PEOPLE} people.` })
  @ArrayUnique((one: { id?: unknown } | null) => sameId(one?.id), AGAIN)
  @ValidateNested({ each: true, ...AGAIN })
  @Type(() => PaymentToSendDto)
  payments!: PaymentToSendDto[];

  @ApiProperty({ description: 'The total of these payments that was shown', example: '16598.00' })
  @Matches(/^\d{1,12}\.\d{2}$/, AGAIN)
  expectedTotal!: string;

  @ApiProperty({ type: [String], format: 'uuid', description: 'Exactly the bank files that these people stand in: somebody has said of each that the bank did not pay them from it, and will not' })
  @IsArray(AGAIN)
  @ArrayMaxSize(500, AGAIN)
  @IsUUID(undefined, { each: true, ...AGAIN })
  notPaidBy!: string[];

  @ApiProperty({ type: [String], format: 'uuid', description: 'The payments to accounts that were never paid from here, which the Owner has checked' })
  @IsArray(AGAIN)
  @ArrayMaxSize(MOST_PEOPLE, AGAIN)
  @IsUUID(undefined, { each: true, ...AGAIN })
  firstTime!: string[];

  @ApiPropertyOptional({ format: 'uuid', description: 'The bank account of the books that the money leaves. Needed while the books are in use' })
  @IsOptional()
  @IsUUID(undefined, AGAIN)
  booksAccountId?: string;

  @ApiPropertyOptional({ description: 'Somebody has said that what is owed stands in the books already. Needed when the run has no entry of its own' })
  @IsOptional()
  @IsBoolean(AGAIN)
  unpaidInBooks?: boolean;
}

export class BankAnswerByHandDto {
  @ApiProperty({ enum: ['PAID', 'NOT_PAID'] })
  @IsIn(['PAID', 'NOT_PAID'], { message: 'Choose whether the bank paid it.' })
  as!: 'PAID' | 'NOT_PAID';

  @ApiProperty({ format: 'date', description: 'With PAID: the day of the payment. With NOT_PAID: today', example: '2027-02-05' })
  @IsCalendarDay({ message: 'Choose a day like 2027-02-05.', minYear: 2020 })
  date!: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'With PAID: the number from the bank statement' })
  @IsOptional()
  @TidyText()
  @MaxLength(100, { message: 'The reference can have at most 100 letters.' })
  @IsString(AGAIN)
  reference?: string;

  @ApiPropertyOptional({ maxLength: 500, description: 'With NOT_PAID: how you know' })
  @IsOptional()
  @TidyText()
  @MaxLength(500, { message: 'The reason can have at most 500 letters.' })
  @IsString(AGAIN)
  reason?: string;
}

class BankChoiceDto {
  @ApiProperty()
  code!: string;
  @ApiProperty()
  name!: string;
  @ApiProperty({ description: 'False: no connection to it exists yet' })
  isReady!: boolean;
}
class BankConnectionDto {
  @ApiProperty()
  bank!: string;
  @ApiProperty()
  name!: string;
  @ApiProperty()
  isOn!: boolean;
  @ApiProperty({ description: 'The last digits of the paying account' })
  accountEnding!: string;
  @ApiProperty()
  ifsc!: string;
  @ApiProperty({ example: '500000.00' })
  monthlyLimit!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Null: not tested since the last change' })
  testedAt!: string | null;
}
export class BankSettingsDto {
  @ApiProperty({ type: [BankChoiceDto] })
  banks!: BankChoiceDto[];
  @ApiProperty({ type: BankConnectionDto, nullable: true })
  connection!: BankConnectionDto | null;
}
class BankTestDto {
  @ApiProperty()
  ok!: boolean;
  @ApiProperty()
  message!: string;
}
class RunBankDto {
  @ApiProperty()
  name!: string;
  @ApiProperty({ description: 'The people of this run can be paid from the bank now' })
  mayPay!: boolean;
  @ApiProperty({ type: [String], description: 'The open payments whose account was never paid from here' })
  firstTime!: string[];
}
export class RunBankAnswerDataDto {
  @ApiProperty({ type: RunBankDto, nullable: true, description: 'Null: not for this reader, switched off, or no bank is connected' })
  bank!: RunBankDto | null;
}
export class BankSettingsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: BankSettingsDto })
  data!: BankSettingsDto;
}
export class BankTestAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: BankTestDto })
  data!: BankTestDto;
}
export class RunBankAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: RunBankAnswerDataDto })
  data!: RunBankAnswerDataDto;
}
