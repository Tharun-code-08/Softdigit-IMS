import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrAccountWay } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsNotEmpty, IsString, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';
import { ANY_NUMBER, anyNumberText } from '../../employees/employee-secrets';
import { PayChangeDto } from '../changes/pay-changes.dto';
import { HrSetupAnswer, TidyText } from '../../hr-setup/hr-setup.dto';

/** What is said beside each field when it is empty or wrong. */
export const SAY = {
  holder: 'Type the name on the account.',
  account: anyNumberText('bankAccountNumber'),
  ifsc: 'An IFSC code has 11 characters, such as HDFC0000123.',
  upi: 'A UPI ID looks like name@bank.',
} as const;
const VERSION = { message: 'Reload the page and try again.' };
const NONE = 'Null in every field of the way: none from that day';

/** The fields of a way must be sent with it, as null when there is none. */
const With = (way: HrAccountWay) => ValidateIf((body: NewBankAccountDto, value: unknown) => body.way === way && value !== null);
const WithoutSpaces = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/\s/g, '') : value));

export class NewBankAccountDto {
  @ApiProperty({ enum: HrAccountWay, description: 'BANK with holder, account and ifsc, or UPI with upi. The fields of the other way are not sent' })
  @IsEnum(HrAccountWay, { message: 'Choose a bank account or a UPI ID.' })
  way!: HrAccountWay;

  @ApiProperty({ format: 'date', description: 'From today to one year ahead. The account before stays in use until then', example: '2027-02-01' })
  @IsCalendarDay({ message: 'Use a day like 2026-10-01.' })
  from!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 150, description: `The name as the bank has it. ${NONE}`, example: 'Asha Raman' })
  @TidyText()
  @With(HrAccountWay.BANK)
  // Above the others: of several that are wrong the lowest one speaks.
  @MaxLength(150, { message: 'The name can have at most 150 letters.' })
  @IsString({ message: SAY.holder })
  @IsNotEmpty({ message: SAY.holder })
  holder?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'The full number. Answers show only its end', example: '500011112222' })
  @WithoutSpaces()
  @With(HrAccountWay.BANK)
  @Matches(ANY_NUMBER, { message: SAY.account })
  account?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'HDFC0000123' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @With(HrAccountWay.BANK)
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: SAY.ifsc })
  ifsc?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 50, description: NONE, example: 'asha@bank' })
  @WithoutSpaces()
  @With(HrAccountWay.UPI)
  @Matches(/^[\w.-]+@[\w.-]+$/, { message: SAY.upi })
  @MaxLength(50, { message: SAY.upi })
  upi?: string | null;

  @ApiProperty({ type: 'integer', minimum: 0, description: 'The version that the page was opened with' })
  @IsInt(VERSION)
  @Min(0, VERSION)
  version!: number;
}

class BankAccountLineDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: HrAccountWay })
  way!: HrAccountWay;

  @ApiProperty({ enum: ['CURRENT', 'COMING', 'PAST'], description: 'For each way at most one is CURRENT. One that comes can be taken back' })
  state!: 'CURRENT' | 'COMING' | 'PAST';

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The first day; null: it was there before accounts had one', example: '2027-02-01' })
  from!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'A line without anything says that there is none from its day' })
  holder!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Only the end of the number', example: '•••• 2222' })
  account!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'HDFC0000123' })
  ifsc!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'asha@bank' })
  upi!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Null when it was taken over from the record of the person', example: 'Meena Iyer' })
  by!: string | null;

  @ApiProperty({ format: 'date-time' })
  at!: string;
}

export class BankAccountsDto {
  @ApiProperty({ type: 'integer', description: 'The version of the employee, with the accounts that are shown as CURRENT. A change sends the one that was opened' })
  version!: number;

  @ApiProperty({ description: 'False without the right to change it, and for the own record' })
  canChange!: boolean;

  @ApiProperty({ enum: ['NOT_NEEDED', 'GIVEN', 'MISSING'], description: 'Whether the person has said yes to the bank text of the privacy notice. While it is missing an account can only be ended or taken back' })
  yes!: 'NOT_NEEDED' | 'GIVEN' | 'MISSING';

  @ApiProperty({ type: [BankAccountLineDto], description: 'Newest first' })
  lines!: BankAccountLineDto[];

  @ApiProperty({ description: 'Whether a change by this person would wait for the Owner' })
  waits!: boolean;

  @ApiProperty({ type: [PayChangeDto], description: 'What waits for the Owner, and what the Owner refused in the last 30 days, newest first. Empty for somebody who only reads accounts' })
  changes!: PayChangeDto[];

  @ApiPropertyOptional({ description: 'Only after entering what counts already: a change that was waiting was taken back with it' })
  takenBack?: boolean;
}

export class BankAccountsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: BankAccountsDto })
  data!: BankAccountsDto;
}
