import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrEsiCoverKind, HrPfBase, HrPfCoverKind, PayLineUnit, PayType, SalaryComponentType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../../hr-setup/hr-setup.dto';
import { PayChangeDto } from '../changes/pay-changes.dto';
import type { DecisionState } from './pay-view';
import type { OpenTax } from './professional-tax';

const VERSION = { message: 'Reload the page and try again.' };
const MONTH = { message: 'Choose a month like 2027-01.' };
const COVER = { message: 'Choose one of the answers.' };
const BASE = { message: 'Choose the limit or full pay.' };
const DAY = { message: 'Use a day like 2027-01-15.' };
const REASON = { message: 'The reason can have at most 500 letters.' };
const PAY_REASON = { message: 'Write why the pay changes.' };
const PEOPLE = { message: 'Choose 1 to 200 people from the list.' };

const IsMonth = () => Matches(/^\d{4}-\d{2}$/, MONTH);
const OrNull = () => ValidateIf((_, value: unknown) => value !== null);
/** Nothing but spaces is no reason. */
const ReasonOrNull = () => applyDecorators(Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value)), OrNull(), IsString(REASON), MaxLength(500, REASON));

export class EndPayLineDto {
  @ApiProperty({ format: 'date', description: 'The last day the line is paid. A day before its start means it was a mistake and is never paid', example: '2027-03-31' })
  @IsCalendarDay(DAY)
  lastDay!: string;

  @ApiProperty({ maxLength: 500 })
  @TidyText()
  @IsString(PAY_REASON)
  @IsNotEmpty(PAY_REASON)
  @MaxLength(500, REASON)
  reason!: string;
}

export class EmployeePayQuery {
  @ApiPropertyOptional({ description: 'The month from which on HR is asked, from 2026-10 to 12 months after this one. Not looked at once the new payroll has started', example: '2027-01' })
  @IsOptional()
  @IsMonth()
  month?: string;
}

export class CoversQuery extends EmployeePayQuery {
  @ApiPropertyOptional({ enum: ['open'], description: 'Only people about whom HR has to decide' })
  @IsOptional()
  @IsIn(['open'], { message: 'Ask for "open", or for everybody.' })
  show?: 'open';
}

/** The version stands for every decision and fact of the person. Every field of these bodies must be sent. */
class WithVersion {
  @ApiProperty({ type: 'integer', minimum: 0, description: 'The version that the page was opened with; 0 while nothing is saved' })
  @IsInt(VERSION)
  @Min(0, VERSION)
  version!: number;
}

class DecisionBody extends WithVersion {
  @ApiProperty({ description: 'From the first month of the new payroll, or 2026-10, to 12 months after this one, and not before the person joins', example: '2027-01' })
  @IsMonth()
  month!: string;

  @ApiProperty({ type: String, nullable: true, maxLength: 500, description: 'Needed when something else is proposed, and for full pay that did not hold before' })
  @ReasonOrNull()
  reason!: string | null;
}

export class SetPfDto extends DecisionBody {
  @ApiProperty({ enum: HrPfCoverKind })
  @IsEnum(HrPfCoverKind, COVER)
  cover!: HrPfCoverKind;

  @ApiProperty({ enum: HrPfBase, description: 'What the employee pays on' })
  @IsEnum(HrPfBase, BASE)
  employeeOn!: HrPfBase;

  @ApiProperty({ enum: HrPfBase, description: 'What the company pays on: full pay only when the employee does' })
  @IsEnum(HrPfBase, BASE)
  employerOn!: HrPfBase;
}

export class SetEsiDto extends DecisionBody {
  @ApiProperty({ enum: HrEsiCoverKind, description: 'UNTIL_PERIOD_END: above the limit, and in until the end of the half-year. The server works out the day' })
  @IsEnum(HrEsiCoverKind, COVER)
  cover!: HrEsiCoverKind;
}

export class SetFactsDto extends WithVersion {
  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'From this day on the ESI limit for people with a disability counts', example: '2027-01-15' })
  @OrNull()
  @IsCalendarDay({ ...DAY, minYear: 1900 })
  disabilityFrom!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'From this month on the new payroll does not pay the person', example: '2027-01' })
  @OrNull()
  @IsMonth()
  notPaidFrom!: string | null;

  @ApiProperty({ type: String, nullable: true, maxLength: 500, description: 'Needed with notPaidFrom, and kept only with it' })
  @ReasonOrNull()
  notPaidReason!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500, description: 'Why the person is free from professional tax; null: they are not. Left out, it stays as it is' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @ReasonOrNull()
  ptFreeReason?: string | null;
}

const AMOUNT = { message: 'Choose an amount.' };
export class SetMaternityDto extends WithVersion {
  @ApiProperty({ enum: ['COMPANY', 'ESI'], description: 'ESI: the days are unpaid here, but nobody counts as absent' })
  @IsIn(['COMPANY', 'ESI'], { message: 'Choose the company or ESI.' })
  paidBy!: 'COMPANY' | 'ESI';
}

export class SetTaxDto extends WithVersion {
  @ApiProperty({ format: 'date', description: 'The first day of the half-year: 1 April or 1 October', example: '2026-10-01' })
  @IsCalendarDay({ message: 'Choose a half-year from the list.' })
  halfYear!: string;

  @ApiProperty({ type: 'integer', nullable: true, description: 'One of the amounts of the place, or 0; null: as the rule says. With notBefore null as well the choice goes' })
  @OrNull()
  @IsInt(AMOUNT)
  @Min(0, AMOUNT)
  amount!: number | null;

  @ApiProperty({ type: String, nullable: true, description: 'The first month in which it may be taken; null: when it is due', example: '2027-02' })
  @OrNull()
  @IsMonth()
  notBefore!: string | null;

  @ApiProperty({ type: String, nullable: true, maxLength: 500, description: 'Needed, but for a yes to what is proposed and for taking a choice away' })
  @ReasonOrNull()
  reason!: string | null;

  @ApiPropertyOptional({ description: 'True once the Owner has read that others can work out from a rest what the own run took. Needed only for such a rest' })
  @IsOptional()
  @IsBoolean({ message: 'Say whether you have read this.' })
  confirmsRest?: boolean;

  @ApiPropertyOptional({ description: 'While there is no start: the month that the page is about', example: '2027-01' })
  @IsOptional()
  @IsMonth()
  month?: string;
}

class ShownPfDto {
  @ApiProperty({ example: '2027-01' })
  @IsMonth()
  month!: string;

  @ApiProperty({ enum: HrPfCoverKind })
  @IsEnum(HrPfCoverKind, COVER)
  cover!: HrPfCoverKind;
}

class ShownEsiDto {
  @ApiProperty({ example: '2027-01' })
  @IsMonth()
  month!: string;

  @ApiProperty({ enum: HrEsiCoverKind })
  @IsEnum(HrEsiCoverKind, COVER)
  cover!: HrEsiCoverKind;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The last day that was shown with it' })
  @OrNull()
  @IsCalendarDay(DAY)
  until!: string | null;
}

class ShownTaxDto {
  @ApiProperty({ format: 'date', example: '2026-10-01' })
  @IsCalendarDay(DAY)
  halfYear!: string;

  @ApiProperty({ type: 'integer', example: 930 })
  @IsInt(AMOUNT)
  amount!: number;

  @ApiPropertyOptional({ description: 'While there is no start: the month that the list is about', example: '2027-01' })
  @IsOptional()
  @IsMonth()
  month?: string;
}

class AcceptedPersonDto extends WithVersion {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, PEOPLE)
  employeeId!: string;

  @ApiProperty({ type: ShownPfDto, nullable: true, description: 'What was shown as proposed; null: nothing to accept' })
  @OrNull()
  @ValidateNested()
  @Type(() => ShownPfDto)
  pf!: ShownPfDto | null;

  @ApiProperty({ type: ShownEsiDto, nullable: true })
  @OrNull()
  @ValidateNested()
  @Type(() => ShownEsiDto)
  esi!: ShownEsiDto | null;

  @ApiPropertyOptional({ type: ShownTaxDto, nullable: true, description: 'An older page does not send it' })
  @IsOptional()
  @ValidateNested()
  @Type(() => ShownTaxDto)
  tax?: ShownTaxDto | null;
}

export class AcceptCoversDto {
  @ApiProperty({ type: [AcceptedPersonDto], minItems: 1, maxItems: 200 })
  @IsArray(PEOPLE)
  @ArrayMinSize(1, PEOPLE)
  @ArrayMaxSize(200, PEOPLE)
  @ValidateNested({ each: true })
  @Type(() => AcceptedPersonDto)
  people!: AcceptedPersonDto[];
}

class PayPartDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'HRA' })
  code!: string;

  @ApiProperty({ example: 'House rent' })
  name!: string;

  @ApiProperty({ enum: SalaryComponentType })
  type!: SalaryComponentType;

  @ApiProperty()
  isStatutory!: boolean;
}

class PayLineDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ format: 'uuid' })
  componentId!: string;

  @ApiProperty({ type: PayPartDto })
  component!: PayPartDto;

  @ApiProperty({ enum: PayLineUnit })
  unit!: PayLineUnit;

  @ApiProperty({ description: 'Rupees, or the percentage', example: '40' })
  amount!: string;

  @ApiProperty({ enum: PayType, description: 'Of a percentage that of the part it is taken of' })
  payType!: PayType;

  @ApiProperty({ type: String, nullable: true, description: 'The part that it is a percentage of', example: 'Basic pay' })
  percentOf!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'What a percentage comes to on its first day from today on; null when its other part is not paid then', example: '7200.00' })
  inRupees!: string | null;

  @ApiProperty({ format: 'date-time' })
  effectiveFrom!: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The last day it is paid' })
  effectiveTo!: Date | null;

  @ApiProperty({ enum: ['CURRENT', 'UPCOMING', 'ENDED'] })
  state!: 'CURRENT' | 'UPCOMING' | 'ENDED' | null;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Who entered it', example: 'Meena Iyer' })
  by!: string | null;
}

const HOURS = 'Of how many hours the full month is, when something is paid per hour';

class WholeMonthDto {
  @ApiProperty({ format: 'date', description: 'Today, the joining day when that is later, or the last day of somebody who has left' })
  day!: string;

  @ApiProperty({ example: '22000.00' })
  pay!: string;

  @ApiProperty({ type: String, nullable: true, description: 'What counts for PF and ESI', example: '14000.00' })
  wages!: string | null;

  @ApiProperty({ type: 'integer', nullable: true, description: HOURS, example: 208 })
  hours!: number | null;
}

class DecisionDto {
  @ApiProperty({ description: 'From this month on until the next one; the first one also holds before it', example: '2027-01' })
  month!: string;

  @ApiProperty({ enum: ['PAST', 'CURRENT', 'COMING'] })
  state!: DecisionState;

  @ApiProperty({ type: String, nullable: true, description: 'Only for the Owner and HR' })
  reason!: string | null;

  @ApiProperty({ example: 'Meena Iyer' })
  by!: string;

  @ApiProperty({ format: 'date-time' })
  at!: string;
}

class PfDecisionDto extends DecisionDto {
  @ApiProperty({ enum: HrPfCoverKind })
  cover!: HrPfCoverKind;

  @ApiProperty({ enum: HrPfBase })
  employeeOn!: HrPfBase;

  @ApiProperty({ enum: HrPfBase })
  employerOn!: HrPfBase;
}

class EsiDecisionDto extends DecisionDto {
  @ApiProperty({ enum: HrEsiCoverKind })
  cover!: HrEsiCoverKind;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Exactly with UNTIL_PERIOD_END', example: '2027-03-31' })
  until!: string | null;
}

class OpenDto {
  @ApiProperty({ example: '2027-01' })
  month!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Exactly with UNTIL_PERIOD_END' })
  until!: string | null;

  @ApiProperty({ example: '₹18,000 a month counts, at most ₹25,000.' })
  why!: string;

  @ApiProperty({ description: 'Nothing is proposed, because it depends on whether the person was in before' })
  asksBefore!: boolean;
}

class OpenPfDto extends OpenDto {
  @ApiProperty({ enum: HrPfCoverKind, nullable: true, description: 'What is proposed; null: the server cannot say, HR has to' })
  cover!: HrPfCoverKind | null;
}

class OpenEsiDto extends OpenDto {
  @ApiProperty({ enum: HrEsiCoverKind, nullable: true, description: 'What is proposed; null: the server cannot say, HR has to' })
  cover!: HrEsiCoverKind | null;
}

const OPEN = 'The first month that needs a decision. Null: none, and always for everybody but the Owner and HR';

class PersonPfDto {
  @ApiProperty({ type: [PfDecisionDto], description: 'Newest first' })
  covers!: PfDecisionDto[];

  @ApiProperty({ type: OpenPfDto, nullable: true, description: OPEN })
  open!: OpenPfDto | null;
}

class PersonEsiDto {
  @ApiProperty({ type: [EsiDecisionDto], description: 'Newest first' })
  covers!: EsiDecisionDto[];

  @ApiProperty({ type: OpenEsiDto, nullable: true, description: OPEN })
  open!: OpenEsiDto | null;
}

class PersonFactsDto {
  @ApiProperty({ type: String, format: 'date', nullable: true })
  disabilityFrom!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '2027-01' })
  notPaidFrom!: string | null;

  @ApiProperty({ type: String, nullable: true })
  notPaidReason!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Why the person is free from professional tax; null: they are not' })
  ptFreeReason!: string | null;
}

class TaxBandDto {
  @ApiProperty({ type: 'integer', nullable: true, description: 'Income of half a year up to which it holds; null: above the last limit', example: 60000 })
  upTo!: number | null;

  @ApiProperty({ type: 'integer', example: 690 })
  amount!: number;
}

const OPEN_TAX: OpenTax[] = ['PLACE', 'JOINED_LATER', 'NO_INCOME', 'CONFIRM', 'NOT_SAID'];

/** Professional tax of a person for a half-year. */
class HalfYearTaxDto {
  @ApiProperty({ format: 'date', example: '2026-10-01' })
  halfYear!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The month whose pay it is taken from, unless it is moved; null: none any more', example: '2027-01' })
  dueWith!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The month whose pay takes the next of it, or would once it is decided; null: nothing more is taken', example: '2027-01' })
  takenWith!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Madurai' })
  place!: string | null;

  @ApiProperty({ type: 'integer', nullable: true, description: 'Of half of the tax year before; null: not known', example: 108000 })
  income!: number | null;

  @ApiProperty({ type: 'integer', nullable: true, description: 'Null: somebody has to say it', example: 1250 })
  amount!: number | null;

  @ApiProperty({ type: 'integer', nullable: true, description: 'What is proposed where HR has to confirm it' })
  proposal!: number | null;

  @ApiProperty({ description: 'Whether somebody picked the amount' })
  chosen!: boolean;

  @ApiProperty({ enum: OPEN_TAX, nullable: true, description: 'What somebody has to do first. PLACE: on Pay setup. NOT_SAID: say on the page of the opening totals what was taken. The others: choose or confirm the amount. Null: nothing' })
  open!: OpenTax | null;

  @ApiProperty({ description: 'Where the amount comes from, in a sentence' })
  why!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The page where something else than a choice is missing; null: none', example: '/hr/payroll/setup' })
  link!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'So far; null: nobody has said, or it is not told', example: '0.00' })
  taken!: string | null;

  @ApiProperty({ type: [String], description: 'The months to which it can be moved', example: ['2027-02', '2027-03'] })
  laterMonths!: string[];

  @ApiProperty({ type: String, nullable: true, description: 'Moved: the first month in which it may be taken', example: '2027-02' })
  notBefore!: string | null;

  @ApiProperty({ description: 'Whether taking the choice back changes something' })
  canTakeBack!: boolean;

  @ApiProperty({ type: 'integer', nullable: true, description: 'An amount that somebody chose and that does not count any more, because another one is proposed now' })
  outdated!: number | null;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Who decided; null: nobody' })
  by!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  at!: string | null;

  @ApiProperty({ type: [TaxBandDto], description: 'The amounts of the place. Empty while it has none' })
  amounts!: TaxBandDto[];

  @ApiPropertyOptional({ description: 'True only for the Owner, who alone decides about it: a rest is taken only for a choice of the Owner. Otherwise left out' })
  settled?: boolean;

  @ApiPropertyOptional({ type: String, description: 'Only for the Owner: what the own runs took', example: '690.00' })
  ownTook?: string;
}

export class EmployeeTaxDto {
  @ApiProperty({ description: 'Free from professional tax' })
  free!: boolean;

  @ApiProperty({ type: [HalfYearTaxDto], description: 'Newest first' })
  halfYears!: HalfYearTaxDto[];
}

class CoverTaxDto {
  @ApiProperty({ format: 'date', example: '2026-10-01' })
  halfYear!: string;

  @ApiProperty({ enum: OPEN_TAX, description: 'What somebody has to do, as on the page of a person' })
  open!: OpenTax;

  @ApiProperty({ type: 'integer', nullable: true, description: 'What can be accepted; null: nothing', example: 930 })
  amount!: number | null;

  @ApiProperty({ type: String, nullable: true, description: 'The later month that HR has chosen, which stays when the amount is accepted', example: '2027-03' })
  notBefore!: string | null;

  @ApiProperty()
  why!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The page where it is put right; null: the page of the person', example: '/hr/payroll/setup' })
  link!: string | null;

  @ApiPropertyOptional({ description: 'True when only the Owner can choose the amount, and somebody else reads this. Otherwise left out' })
  asksOwner?: boolean;
}

const NOT_REGISTERED = 'Null: the company is not registered for it';
const ESI_NOT_TOLD = `${NOT_REGISTERED}, or tellsEsi is false`;
const TELLS_ESI = 'Whether ESI is told: only to the Owner and HR';

export class EmployeePayDto {
  @ApiProperty({ type: 'integer', description: '0 while nothing is decided, and for everybody but the Owner and HR' })
  version!: number;

  @ApiProperty()
  canChange!: boolean;

  @ApiProperty({ enum: PayType })
  payType!: PayType;

  @ApiProperty({ type: String, nullable: true, description: 'From this month on the new payroll makes the runs; null: it has not been started', example: '2027-01' })
  firstMonth!: string | null;

  @ApiProperty({ type: [PayLineDto], description: 'From today on: what is paid now, what is planned, and last the parts that have ended' })
  lines!: PayLineDto[];

  @ApiProperty({ type: WholeMonthDto, nullable: true, description: 'Null without pay on the day, and while a part has no kind' })
  wholeMonth!: WholeMonthDto | null;

  @ApiProperty({ type: [String], description: 'The parts of that day that have no kind yet, so nobody can say what counts' })
  withoutKind!: string[];

  @ApiProperty({ type: PersonPfDto, nullable: true, description: NOT_REGISTERED })
  pf!: PersonPfDto | null;

  @ApiProperty({ type: PersonEsiDto, nullable: true, description: ESI_NOT_TOLD })
  esi!: PersonEsiDto | null;

  @ApiProperty({ description: TELLS_ESI })
  tellsEsi!: boolean;

  @ApiProperty({ type: EmployeeTaxDto, nullable: true, description: 'Professional tax. Null for everybody but the Owner and HR' })
  tax!: EmployeeTaxDto | null;

  @ApiProperty({ type: PersonFactsDto, nullable: true, description: 'Only for the Owner and HR' })
  facts!: PersonFactsDto | null;

  @ApiProperty({ description: 'Whether a change of pay by this person would wait for the Owner' })
  waits!: boolean;

  @ApiProperty({ type: [PayChangeDto], description: 'What waits for the Owner, and what the Owner refused in the last 30 days, newest first. Empty for somebody who only reads pay' })
  changes!: PayChangeDto[];
}

export class EmployeePayAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: EmployeePayDto })
  data!: EmployeePayDto;
}

class CoverEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Asha Rao' })
  name!: string;

  @ApiProperty({ example: 'EMP-00012' })
  employeeCode!: string;
}

class CoverPfDto {
  @ApiProperty({ enum: HrPfCoverKind, nullable: true, description: 'What holds now, or in the first month when that is later; null: nothing is decided' })
  now!: HrPfCoverKind | null;

  @ApiProperty({ type: OpenPfDto, nullable: true, description: OPEN })
  open!: OpenPfDto | null;
}

class CoverEsiDto {
  @ApiProperty({ enum: HrEsiCoverKind, nullable: true, description: 'What holds now, or in the first month when that is later; null: nothing is decided' })
  now!: HrEsiCoverKind | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  until!: string | null;

  @ApiProperty({ type: OpenEsiDto, nullable: true, description: OPEN })
  open!: OpenEsiDto | null;
}

class CoverPersonDto {
  @ApiProperty({ type: CoverEmployeeDto })
  employee!: CoverEmployeeDto;

  @ApiProperty({ type: 'integer', description: 'As on the page of the person' })
  version!: number;

  @ApiProperty({ description: 'False for the own record: only the Owner decides about that one' })
  mayDecide!: boolean;

  @ApiPropertyOptional({ description: 'True when only the Owner sees the pay of this person, who is in no run then. Otherwise left out: others do not get such a person at all' })
  isPayHidden?: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'The pay of a whole month; null without pay, and while a part has no kind', example: '40000.00' })
  pay!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'What of it counts for PF and ESI', example: '20000.00' })
  wages!: string | null;

  @ApiProperty({ type: 'integer', nullable: true, description: HOURS, example: 208 })
  hours!: number | null;

  @ApiProperty({ type: CoverPfDto, nullable: true, description: NOT_REGISTERED })
  pf!: CoverPfDto | null;

  @ApiProperty({ type: CoverEsiDto, nullable: true, description: ESI_NOT_TOLD })
  esi!: CoverEsiDto | null;

  @ApiProperty({ type: CoverTaxDto, nullable: true, description: 'The first half-year whose professional tax somebody has to decide about. Null: none, and always for everybody but the Owner and HR' })
  tax!: CoverTaxDto | null;
}

export class CoversDto {
  @ApiProperty({ description: 'The month from which on HR is asked', example: '2027-01' })
  month!: string;

  @ApiProperty({ type: [CoverPersonDto], description: 'By name: everybody who works here from that month on. People whose pay only the Owner sees are there only for the Owner' })
  people!: CoverPersonDto[];

  @ApiProperty({ type: 'integer', description: 'About how many people HR has to decide; 0 for everybody but the Owner and HR' })
  open!: number;

  @ApiProperty({ description: TELLS_ESI })
  tellsEsi!: boolean;
}

export class CoversAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: CoversDto })
  data!: CoversDto;
}

class CoverLeftDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ description: 'Why nothing was saved for this person', example: 'Something else is proposed now. Load the list again.' })
  text!: string;
}

export class CoversAcceptedDto {
  @ApiProperty({ type: 'integer' })
  saved!: number;

  @ApiProperty({ type: [CoverLeftDto] })
  left!: CoverLeftDto[];
}

export class CoversAcceptedAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: CoversAcceptedDto })
  data!: CoversAcceptedDto;
}
