import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrLocalBodyKind } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsString, IsUUID, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../../hr-setup/hr-setup.dto';
import { MISSING_CODES, type MissingCode } from './start-check';

const filled = (_: unknown, value: unknown) => value !== null;
const VERSION = { message: 'Reload the page and try again.' };
const YES_OR_NO = { message: 'Say true or false.' };
const DAY = { message: 'Use a day like 2026-10-01.' };
const CODE = { message: 'The code can have at most 30 letters and numbers.' };
const MONTH = { message: 'Use a month like 2027-01.' };
const PLACE = { message: 'Choose a town or village.' };
const NAME = { message: 'Enter the name of the town or village.' };
const DOCUMENT = { message: 'Say what the amounts were compared with.' };
const INTEGERS = { type: 'array', items: { type: 'integer' } } as const;

/** The version stands for everything on the page: the setup, its places and shops. Every field of these bodies must be sent. */
class WithVersion {
  @ApiProperty({ type: 'integer', minimum: 0, description: 'The version that the page was opened with; 0 while nothing is saved' })
  @IsInt(VERSION)
  @Min(0, VERSION)
  version!: number;
}

export class VersionQuery {
  @ApiProperty({ type: 'integer', minimum: 0, description: 'The version that the page was opened with' })
  @Type(() => Number)
  @IsInt(VERSION)
  @Min(0, VERSION)
  version!: number;
}

export class PaySetupQuery {
  @ApiPropertyOptional({ description: 'The month that "missing" is about, from 2026-10 to 12 months after this one. Not looked at once the new payroll has started', example: '2027-01' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsString(MONTH)
  month?: string;
}

export class SavePaySetupDto extends WithVersion {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'For people without a shop. A shop in use; after the start there has to be one' })
  @ValidateIf(filled)
  @IsUUID(undefined, { message: 'Choose a shop.' })
  defaultShopId!: string | null;

  @ApiProperty({ type: Boolean, nullable: true, description: 'Null: nobody has said it yet. After the start a registered company stays registered' })
  @ValidateIf(filled)
  @IsBoolean(YES_OR_NO)
  pfRegistered!: boolean | null;

  @ApiProperty({ type: String, nullable: true, maxLength: 30, description: 'Needed with a registration, as its first day, and kept only with one', example: 'TNMAS0012345000' })
  @TidyText()
  @ValidateIf(filled)
  @IsString(CODE)
  @MaxLength(30, CODE)
  pfCode!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true, example: '2024-04-01' })
  @ValidateIf(filled)
  @IsCalendarDay(DAY)
  pfSince!: string | null;

  @ApiProperty({ type: Boolean, nullable: true })
  @ValidateIf(filled)
  @IsBoolean(YES_OR_NO)
  esiRegistered!: boolean | null;

  @ApiProperty({ type: String, nullable: true, maxLength: 30, example: '51000123450000999' })
  @TidyText()
  @ValidateIf(filled)
  @IsString(CODE)
  @MaxLength(30, CODE)
  esiCode!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true, example: '2024-04-01' })
  @ValidateIf(filled)
  @IsCalendarDay(DAY)
  esiSince!: string | null;
}

export class StartPayrollDto extends WithVersion {
  @ApiProperty({ description: 'From 2026-10 to 12 months after this one', example: '2027-01' })
  @IsString(MONTH)
  firstMonth!: string;

  @ApiProperty({ description: 'Ends every typed PF, ESI, tax or advance deduction on the day before the first month' })
  @IsBoolean(YES_OR_NO)
  endOldDeductions!: boolean;

  @ApiProperty({ description: 'Deletes the drafts for the first month and later ones, with everything typed into them' })
  @IsBoolean(YES_OR_NO)
  deleteDrafts!: boolean;
}

/** Words and no boolean: a query is text, and the text "false" would count as yes. */
export class TakeBackStartQuery extends VersionQuery {
  @ApiProperty({ enum: ['true', 'false'], description: 'With true the deductions that the start has ended are entered again' })
  @IsIn(['true', 'false'], YES_OR_NO)
  bringBack!: 'true' | 'false';
}

export class NewLocalBodyDto extends WithVersion {
  @ApiProperty({ enum: HrLocalBodyKind })
  @IsEnum(HrLocalBodyKind, PLACE)
  kind!: HrLocalBodyKind;

  @ApiProperty({ maxLength: 100, description: 'Not looked at for CHENNAI, which has one name. With that name it is CHENNAI, whatever kind is sent', example: 'Madurai' })
  @TidyText()
  @ValidateIf(({ kind }: NewLocalBodyDto) => kind !== HrLocalBodyKind.CHENNAI)
  @IsString(NAME)
  @IsNotEmpty(NAME)
  @MaxLength(100, { message: 'The name can have at most 100 letters.' })
  name!: string;
}

export class ConfirmLocalBodyDto extends WithVersion {
  @ApiProperty({ format: 'date', description: 'The first day of the half-year: one of halfYears. The same one again replaces its amounts', example: '2026-10-01' })
  @IsCalendarDay(DAY)
  from!: string;

  @ApiProperty({ ...INTEGERS, description: 'Whole rupees for the half-year, one for each band and one for everything above', example: [0, 135, 315, 690, 1025, 1250] })
  @IsArray({ message: 'Enter six amounts, one for each band.' })
  amounts!: number[];

  @ApiProperty({ maxLength: 200, description: 'What the amounts were compared with', example: 'Notice of the corporation of 30 December 2024' })
  @TidyText()
  @IsString(DOCUMENT)
  @IsNotEmpty(DOCUMENT)
  @MaxLength(200, { message: 'This can have at most 200 letters.' })
  document!: string;

  @ApiProperty({ format: 'date', description: 'Its date, today at the latest', example: '2024-12-30' })
  @IsCalendarDay(DAY)
  documentDate!: string;
}

export class ShopPlaceDto extends WithVersion {
  @ApiProperty({ description: 'The two letters of a state, as GST writes them', example: 'TN' })
  @IsString({ message: 'Choose a state.' })
  state!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Where the shop is in Tamil Nadu; null for a shop outside' })
  @ValidateIf(filled)
  @IsUUID(undefined, PLACE)
  localBodyId!: string | null;
}

class MissingDto {
  @ApiProperty({ enum: MISSING_CODES })
  code!: MissingCode;

  @ApiProperty({ example: 'T. Nagar and Velachery have no town or village yet.' })
  text!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The page where it is put right; null: Pay setup' })
  link!: string | null;
}

export class PaySetupDto extends SavePaySetupDto {
  @ApiProperty({ type: String, nullable: true, description: 'From this month on the new payroll makes the runs; null: it has not been started', example: '2027-01' })
  firstMonth!: string | null;

  @ApiProperty({ description: 'The month that "missing" is about', example: '2027-01' })
  month!: string;

  @ApiProperty({ type: 'integer', nullable: true, description: 'After the start and only for the Owner: how many people get their old deductions back when the start is taken back' })
  endedPeople!: number | null;

  @ApiProperty({ type: [MissingDto], description: 'What HR still has to enter before the new payroll can work out the month. Who has no decision about PF or ESI is only for the Owner and HR' })
  missing!: MissingDto[];

  @ApiProperty({ description: 'Whether "missing" would name everybody whose PF or ESI is not decided or who has no opening totals: for the Owner, and for HR while no pay is hidden. It does not say whether somebody is' })
  tellsCovers!: boolean;

  @ApiProperty({ type: [String], description: 'Sentences for a company that is not registered for PF or ESI and soon has to be' })
  warnings!: string[];
}

class ConfirmedAmountsDto {
  @ApiProperty({ format: 'date', description: 'The first day of the half-year. The amounts hold until the next ones', example: '2026-10-01' })
  from!: string;

  @ApiProperty(INTEGERS)
  amounts!: number[];

  @ApiProperty()
  document!: string;

  @ApiProperty({ format: 'date' })
  documentDate!: string;

  @ApiProperty({ example: 'Meena Iyer' })
  by!: string;

  @ApiProperty({ format: 'date-time' })
  at!: string;
}

class LocalBodyDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Madurai' })
  name!: string;

  @ApiProperty({ enum: HrLocalBodyKind })
  kind!: HrLocalBodyKind;

  @ApiProperty({ ...INTEGERS, nullable: true, description: 'The amounts of the law, to compare with a document of the place; null: they are not certain for it' })
  startAmounts!: number[] | null;

  @ApiProperty({ ...INTEGERS, description: 'The months whose pay it is taken from', example: [8, 1] })
  cutMonths!: number[];

  @ApiProperty({ type: [ConfirmedAmountsDto], description: 'Newest first' })
  confirmed!: ConfirmedAmountsDto[];
}

class ShopWithPlaceDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'T. Nagar' })
  name!: string;

  @ApiProperty({ type: 'integer', description: 'How many people work there today, or will on their first day' })
  people!: number;

  @ApiProperty({ description: 'False: switched off. It cannot become the default shop' })
  isActive!: boolean;

  @ApiProperty({ type: String, nullable: true, example: 'TN' })
  state!: string | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  localBodyId!: string | null;
}

export class LocalBodiesDto {
  @ApiProperty({ type: 'integer', description: 'The same as in Pay setup' })
  version!: number;

  @ApiProperty({ ...INTEGERS, description: 'The income of a half-year up to which each band goes', example: [21000, 30000, 45000, 60000, 75000] })
  upTo!: number[];

  @ApiProperty({ type: [String], description: 'The first days of the half-years that can be confirmed, newest first', example: ['2027-04-01', '2026-10-01'] })
  halfYears!: string[];

  @ApiProperty({ type: [LocalBodyDto], description: 'By name' })
  places!: LocalBodyDto[];

  @ApiProperty({ type: [ShopWithPlaceDto], description: 'By name: the shops in use, and one that is switched off while its place is needed, while it has one, and while it is the default shop' })
  shops!: ShopWithPlaceDto[];
}

export class PaySetupAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PaySetupDto })
  data!: PaySetupDto;
}

export class LocalBodiesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: LocalBodiesDto })
  data!: LocalBodiesDto;
}
