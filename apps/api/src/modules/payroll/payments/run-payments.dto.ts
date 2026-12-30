import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrBankAttemptState, HrPaymentHow, HrPaymentState } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../../hr-setup/hr-setup.dto';

/** More people than any company here pays at once. */
const MOST_PEOPLE = 2_000;
const MOST_FILES = 500;
const AGAIN = { message: 'Load the page again.' };
const WHO = { message: 'Choose who was paid.' };
const IN_FILE = { message: 'Choose who stands in the file.' };
const FROM_LIST = { message: 'Choose from the list.' };
const DAY = { message: 'Choose a day like 2027-02-05.', minYear: 2020 };
const REASON = { message: 'Write why.' };
/** A field that is always sent, and can be null. */
const OrNull = () => ValidateIf((_: object, value: unknown) => value !== null);
const sameId = (id: unknown) => (typeof id === 'string' ? id.toLowerCase() : id);

class NotPaidByDto {
  @ApiProperty({ type: [String], format: 'uuid', description: 'Exactly the bank files that these people stand in, but for the one that has just paid them: somebody has said of each that the bank did not pay them from it, and will not' })
  @IsArray(AGAIN)
  @ArrayMaxSize(MOST_FILES, AGAIN)
  @IsUUID(undefined, { each: true, ...AGAIN })
  notPaidBy!: string[];
}
class ShownPaymentsDto extends NotPaidByDto {
  @ApiProperty({ description: 'The total of these payments that was shown', example: '16598.00' })
  @Matches(/^\d{1,12}\.\d{2}$/, AGAIN)
  expectedTotal!: string;
}

export class RecordPaymentsDto extends ShownPaymentsDto {
  @ApiProperty({ type: [String], format: 'uuid', maxItems: MOST_PEOPLE, description: 'The payments of the people who were paid' })
  @IsArray(WHO)
  @ArrayMinSize(1, WHO)
  @ArrayMaxSize(MOST_PEOPLE, { message: `Choose at most ${MOST_PEOPLE} people.` })
  @ArrayUnique(sameId, AGAIN)
  @IsUUID(undefined, { each: true, ...AGAIN })
  ids!: string[];

  @ApiProperty({ enum: HrPaymentHow })
  @IsEnum(HrPaymentHow, { message: 'Choose how it was paid.' })
  how!: HrPaymentHow;

  @ApiProperty({ format: 'date', description: 'The day of the payment, not after today', example: '2027-02-04' })
  @IsCalendarDay(DAY)
  date!: string;

  @ApiProperty({ type: String, nullable: true, maxLength: 100, description: 'The number from the bank, the UPI app or the cheque. Null only for cash' })
  @TidyText()
  @OrNull()
  // Above the other: of several that are wrong the lowest one speaks.
  @MaxLength(100, { message: 'The reference can have at most 100 letters.' })
  @IsString(AGAIN)
  reference!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'With BANK: the bank file that paid them. Null: paid by hand' })
  @OrNull()
  @IsUUID(undefined, AGAIN)
  fileId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', description: 'The bank or cash account of the books that the money left. Needed for a day on which the books are in use' })
  @IsOptional()
  @IsUUID(undefined, AGAIN)
  booksAccountId?: string;

  @ApiPropertyOptional({ description: 'Somebody has said that what is owed stands in the books already. Needed when the run has no entry of its own' })
  @IsOptional()
  @IsBoolean(AGAIN)
  unpaidInBooks?: boolean;
}

class PaymentInFileDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, AGAIN)
  id!: string;

  @ApiProperty({ format: 'uuid', description: 'The bank account that was shown as the one of today' })
  @IsUUID(undefined, AGAIN)
  bankAccountId!: string;
}
export class MakePaymentFileDto extends ShownPaymentsDto {
  @ApiProperty({ enum: ['xlsx', 'csv'] })
  @IsIn(['xlsx', 'csv'], FROM_LIST)
  format!: 'xlsx' | 'csv';

  @ApiProperty({ type: 'integer', minimum: 1, description: 'The number that the file will have. When another file has it already, none is made' })
  @IsInt(AGAIN)
  @Min(1, AGAIN)
  no!: number;

  @ApiProperty({ type: [PaymentInFileDto], maxItems: MOST_PEOPLE })
  @IsArray(IN_FILE)
  @ArrayMinSize(1, IN_FILE)
  @ArrayMaxSize(MOST_PEOPLE, { message: `Choose at most ${MOST_PEOPLE} people.` })
  @ArrayUnique((one: { id?: unknown } | null) => sameId(one?.id), AGAIN)
  @ValidateNested({ each: true, ...AGAIN })
  @Type(() => PaymentInFileDto)
  payments!: PaymentInFileDto[];
}

class WhyDto {
  @ApiProperty({ maxLength: 500, description: 'Only the Owner and HR can read it' })
  @TidyText()
  @MaxLength(500, { message: 'The reason can have at most 500 letters.' })
  @IsString(REASON)
  @IsNotEmpty(REASON)
  reason!: string;
}
export class ReleasePaymentDto extends WhyDto {}
export class HoldPaymentDto extends WhyDto {
  @ApiProperty({ type: [String], format: 'uuid', description: 'The bank file that the person stands in, once somebody has said that the bank did not pay from it, and will not. Else empty' })
  @IsArray(AGAIN)
  @ArrayMaxSize(MOST_FILES, AGAIN)
  @IsUUID(undefined, { each: true, ...AGAIN })
  notPaidBy!: string[];
}
export class UndoPaymentDto extends WhyDto {
  @ApiProperty({ enum: ['CAME_BACK', 'MISTAKE'], description: 'CAME_BACK: the bank gave the money back. MISTAKE: it was never sent' })
  @IsIn(['CAME_BACK', 'MISTAKE'], FROM_LIST)
  as!: 'CAME_BACK' | 'MISTAKE';

  @ApiProperty({ format: 'date', description: 'The day on which it came back or was noticed, from the day of the payment to today', example: '2027-02-05' })
  @IsCalendarDay(DAY)
  date!: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'With CAME_BACK, for a payment without an entry in the books while they are in use: the account that the money came to' })
  @IsOptional()
  @IsUUID(undefined, AGAIN)
  booksAccountId?: string;
}

class PaidEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  name!: string;
  @ApiProperty()
  employeeCode!: string;
}
class PaymentBankDto {
  @ApiProperty({ enum: HrBankAttemptState })
  status!: HrBankAttemptState;
  @ApiProperty({ type: String, nullable: true, description: 'What the bank or the app says about it. Only for the Owner and HR' })
  message!: string | null;
  @ApiProperty({ format: 'date-time' })
  at!: string;
}
class PaymentAccountDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ type: String, nullable: true })
  holder!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'The last digits of the number' })
  ending!: string | null;
  @ApiProperty({ type: String, nullable: true })
  ifsc!: string | null;
}
export class RunPaymentDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ type: PaidEmployeeDto })
  employee!: PaidEmployeeDto;
  @ApiProperty({ example: '9000.00' })
  amount!: string;
  @ApiProperty({ enum: HrPaymentState, description: 'CAME_BACK and MISTAKE are followed by a new payment' })
  state!: HrPaymentState;
  @ApiProperty({ description: 'Whether the reader may record, hold, release or undo it' })
  mayChange!: boolean;
  @ApiProperty({ description: 'Whether it may go into a bank file that the reader makes' })
  mayPutInFile!: boolean;
  @ApiProperty({ description: 'The payment of the reader, who is not the Owner' })
  isOwn!: boolean;
  @ApiProperty({ description: 'The pay of the person is hidden. Only the Owner is told' })
  isHidden!: boolean;
  @ApiProperty({ enum: HrPaymentHow, nullable: true })
  how!: HrPaymentHow | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  paidOn!: string | null;
  @ApiProperty({ type: String, nullable: true })
  reference!: string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  undoneOn!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Only for the Owner and HR' })
  reason!: string | null;
  @ApiProperty({ description: 'It has an entry in the books' })
  inBooks!: boolean;
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'The file that it stands in, or was paid by' })
  fileId!: string | null;
  @ApiProperty({ type: [String], format: 'uuid', description: 'Every file that holds the person, also one that does not pay them any more' })
  inFiles!: string[];
  @ApiProperty({ type: PaymentBankDto, nullable: true, description: 'The newest instruction to the bank about this payment' })
  bank!: PaymentBankDto | null;
  @ApiProperty({ type: PaymentAccountDto, nullable: true, description: 'Of an open payment: that of its file. Of one that was made: the one used. Null without either, and without employee:private' })
  account!: PaymentAccountDto | null;
  @ApiProperty({ type: PaymentAccountDto, nullable: true, description: 'Of an open payment: the one that counts today, to which a new file pays' })
  accountNow!: PaymentAccountDto | null;
  @ApiProperty({ type: String, nullable: true, description: 'The UPI ID of today, or the one used' })
  upi!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Why the person cannot stand in a new bank file' })
  problem!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'What is another one about the account than somebody may think, or that the Owner goes on with this payment' })
  other!: string | null;
  @ApiProperty({ description: 'It is open, and recording it gives out at least one payslip of the person: all of this run that are not given out yet, also those for earlier months' })
  givesPayslip!: boolean;
}
export class PaymentFileDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ type: 'integer', description: 'Counted for each run, apart for the files of the Owner alone' })
  no!: number;
  @ApiProperty({ description: 'With people whose pay is hidden. Only the Owner is told of it' })
  own!: boolean;
  @ApiProperty({ enum: ['xlsx', 'csv'] })
  format!: string;
  @ApiProperty({ type: 'integer', nullable: true, description: 'This and the next one are null when somebody stood in it whom the reader may not see' })
  people!: number | null;
  @ApiProperty({ type: String, nullable: true })
  total!: string | null;
  @ApiProperty({ type: 'integer', description: 'How many of its people it does not pay any more, of those whom the reader sees' })
  gone!: number;
  @ApiProperty({ example: 'Meena Iyer' })
  by!: string;
  @ApiProperty({ format: 'date-time' })
  at!: string;
}
export class RunPaymentsDto {
  @ApiProperty({ description: 'False: the run was approved before there were payments' })
  made!: boolean;
  @ApiProperty({ description: 'Somebody in this run is with the Owner' })
  withOwner!: boolean;
  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Null for a run without such a day' })
  payDue!: string | null;
  @ApiProperty({ enum: ['NONE', 'PART', 'ALL'], description: 'Of the people that the reader sees' })
  paid!: 'NONE' | 'PART' | 'ALL';
  @ApiProperty({ type: String, nullable: true, description: 'Of what is open, held and paid. Null when somebody is with the Owner' })
  total!: string | null;
  @ApiProperty()
  mayRecord!: boolean;
  @ApiProperty()
  mayMakeFile!: boolean;
  @ApiProperty()
  seesAccounts!: boolean;
  @ApiProperty({ type: [RunPaymentDto], description: 'By name, and those of one person the oldest first' })
  payments!: RunPaymentDto[];
  @ApiProperty({ type: [PaidEmployeeDto], description: 'Whose payslips have still to be given out although no payment does it any more: they are paid, or get no money from this run. By name, and only whom the reader sees' })
  payslipsLeft!: PaidEmployeeDto[];
  @ApiProperty({ type: [PaymentFileDto], description: 'The newest first' })
  files!: PaymentFileDto[];
}
export class RunPaymentsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: RunPaymentsDto })
  data!: RunPaymentsDto;
}
