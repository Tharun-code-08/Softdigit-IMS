import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrOwedKind, PayrollRunStatus, PayrollRunType } from '@prisma/client';
import { IsUUID, ValidateIf } from 'class-validator';
import { AttendanceShopDto } from '../attendance/punches.dto';
import type { Counts } from '../attendance/today';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { NO_SHOP } from '../hr-setup/roster.dto';

const HIDDEN_BLOCK = 'Null when it is switched off, when the caller may not see it, or when nobody can know it';

export class NamedDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ example: 'Asha Rao' })
  name!: string;
}
export class NameListDto {
  @ApiProperty({ type: 'integer', description: 'How many there are' })
  count!: number;
  @ApiProperty({ type: [NamedDto], description: 'At most 20 of them' })
  people!: NamedDto[];
}

class HomeSetupDto {
  @ApiProperty({ type: 'integer', description: 'Lines of the setup list that are missing, never 0' })
  missing!: number;
}
class HomeLeaverLoginsDto {
  @ApiProperty({ example: 'Ravi has left, and their paid login is still open. The Owner or an Admin closes it on the Users page.' })
  text!: string;
  @ApiProperty({ example: '/hr/employees' })
  to!: string;
}
class HomePeopleDto {
  @ApiProperty({ type: 'integer', description: 'They work here today' })
  working!: number;
  @ApiProperty({ type: 'integer' })
  onNotice!: number;
  @ApiProperty({ type: 'integer', description: 'Joined in the last 30 days' })
  joined!: number;
  @ApiProperty({ type: 'integer', description: 'With a last day within the next 30 days' })
  leaving!: number;
}
class HomePhoneAppDto {
  @ApiProperty({ type: 'integer', description: 'They have a login, also a paid one' })
  joined!: number;
  @ApiProperty({ type: 'integer' })
  invited!: number;
  @ApiProperty({ type: 'integer', description: 'Invited, but the invitation is over' })
  expired!: number;
  @ApiProperty({ type: 'integer' })
  notInvited!: number;
  @ApiProperty({ type: 'integer' })
  blocked!: number;
  @ApiProperty({ type: 'integer', nullable: true, description: 'New phones that wait for HR. Null with attendance: then GET /hr-approvals/counts has them' })
  phonesWaiting!: number | null;
}
class HomeDocumentsDto {
  @ApiProperty({ type: 'integer', description: 'Their end date has passed' })
  over!: number;
  @ApiProperty({ type: 'integer', description: 'They end today or within the next 30 days' })
  soon!: number;
  @ApiProperty({ type: NameListDto, description: 'Whose documents these are, the earliest end first' })
  people!: NameListDto;
}
class HomeNoticeDto {
  @ApiProperty({ type: 'integer' })
  unread!: number;
  @ApiProperty({ type: NameListDto, nullable: true, description: 'They do not agree, and no other way than the phone app is set for their check-ins. Null with attendance: then GET /hr-approvals/counts has them' })
  notAgreed!: NameListDto | null;
  @ApiProperty({ type: NameListDto, description: 'They said no to keeping a bank account, and one is still here' })
  accountAfterNo!: NameListDto;
}
class HomeNotReadyDto {
  @ApiProperty({ type: NameListDto, description: 'Neither a bank account nor a UPI ID' })
  withoutAccount!: NameListDto;
  @ApiProperty({ type: NameListDto, description: 'No pay is set for them today, by the check of the payroll run' })
  withoutPay!: NameListDto;
}

export class HomeRunSinceDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ description: "The Owner's own run, for the people whose pay is hidden. It opens by its id, and the other one by its month" })
  ownerOnly!: boolean;
  @ApiProperty({ example: '2026-12' })
  month!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  since!: string | null;
  @ApiProperty({ enum: PayrollRunType })
  type!: PayrollRunType;
  @ApiPropertyOptional({ type: [NamedDto], description: 'Who is in a leaver or an extra run' })
  people?: NamedDto[];
}
export class HomeLateRunDto extends HomeRunSinceDto {
  @ApiPropertyOptional({ type: String, format: 'date', nullable: true, description: 'This and the next two only of the new payroll: when the pay was due. Null for a run without such a day' })
  due?: string | null;
  @ApiPropertyOptional({ type: 'integer', description: 'How many people are still to be paid. None, and nobody held: nobody can be paid by it before it is approved again' })
  open?: number;
  @ApiPropertyOptional({ type: 'integer', description: 'How many salaries are held' })
  held?: number;
}
class HomeRunBeforeDto {
  @ApiProperty({ example: '2026-11' })
  month!: string;
  @ApiProperty({ type: 'integer', description: 'How many people more; below zero: fewer' })
  people!: number;
  @ApiProperty({ example: '12000.00', description: 'How much more; below zero: less' })
  net!: string;
}
class HomeRunDto {
  @ApiProperty({ example: '2026-12' })
  month!: string;
  @ApiProperty({ enum: PayrollRunStatus })
  status!: PayrollRunStatus;
  @ApiProperty({ type: 'integer', nullable: true, description: 'Null while the payslips are not made' })
  people!: number | null;
  @ApiProperty({ type: String, nullable: true, example: '410000.00' })
  net!: string | null;
  @ApiProperty({ type: HomeRunBeforeDto, nullable: true, description: 'The difference to the newest run before it that has payslips' })
  before!: HomeRunBeforeDto | null;
}
class HomeSinceDto {
  @ApiProperty({ format: 'date-time' })
  at!: string;
  @ApiProperty({ format: 'date', example: '2026-12-01', description: 'The day of it in the company’s time zone' })
  day!: string;
  @ApiProperty({ type: String, nullable: true, example: '2026-11', description: 'The month of the run that was approved then; null when there was none, and it is 30 days ago' })
  month!: string | null;
}
class HomeEndedPartDto {
  @ApiProperty({ example: 'HRA', description: 'The code of the salary component' })
  part!: string;
  @ApiProperty({ format: 'date', example: '2026-12-31' })
  lastDay!: string;
}
class HomeEndedPartsDto {
  @ApiProperty({ type: 'integer' })
  count!: number;
  @ApiProperty({ type: [HomeEndedPartDto], description: 'The newest 20, each component once' })
  parts!: HomeEndedPartDto[];
}
class HomeSameNumberDto {
  @ApiProperty({ type: 'integer', description: 'How many numbers belong to more than one person' })
  count!: number;
  @ApiProperty({ type: [NameListDto], description: 'The people behind at most 20 of them' })
  numbers!: NameListDto[];
}
class HomeLookDto {
  @ApiProperty({ type: NameListDto })
  added!: NameListDto;
  @ApiProperty({ type: NameListDto })
  left!: NameListDto;
  @ApiProperty({ type: NameListDto })
  bank!: NameListDto;
  @ApiProperty({ type: NameListDto })
  pay!: NameListDto;
  @ApiProperty({ type: HomeEndedPartsDto, description: 'Salary components that somebody ended for everybody' })
  endedParts!: HomeEndedPartsDto;
  @ApiProperty({ type: HomeSameNumberDto, description: 'As it is now, not only since the approval' })
  sameNumber!: HomeSameNumberDto;
}
class HomeHrLineDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ example: 'SHIFT_TIMES_CHANGED' })
  action!: string;
  @ApiProperty({ type: String, nullable: true, example: 'Morning', description: 'The shop, shift or holiday, or the key of the setting' })
  thing!: string | null;
  @ApiProperty({ example: 'Meera Nair' })
  by!: string;
  @ApiProperty({ format: 'date-time' })
  at!: string;
}
class HomeHrChangesDto {
  @ApiProperty({ type: 'integer' })
  count!: number;
  @ApiProperty({ type: [HomeHrLineDto], description: 'The newest 20' })
  lines!: HomeHrLineDto[];
}
export class HomeOwnerDto {
  @ApiProperty({ type: [HomeRunSinceDto], description: 'Payroll runs that wait for the Owner, and since when' })
  needsYou!: HomeRunSinceDto[];
  @ApiProperty({ type: HomeRunDto, nullable: true, description: 'The newest run; null when there is none' })
  run!: HomeRunDto | null;
  @ApiProperty({ type: [HomeLateRunDto], description: 'Payroll runs that are approved and not paid. Those of the new payroll from the day after their pay was due, and on every day while a salary is held' })
  late!: HomeLateRunDto[];
  @ApiProperty({ type: HomeSinceDto, description: 'The last approval of a run: `look` and `hrChanged` begin here' })
  since!: HomeSinceDto;
  @ApiProperty({ type: HomeLookDto, description: 'Never an amount, an account number or a mobile number' })
  look!: HomeLookDto;
  @ApiProperty({ type: HomeHrChangesDto, description: 'Settings, check-in rules of shops, shifts and holidays, changed by anybody who is not an Owner' })
  hrChanged!: HomeHrChangesDto;
  @ApiProperty({ type: HomeLeaverLoginsDto, nullable: true, description: 'Somebody has left, and their paid login still opens; null when there is none' })
  leaverLogins!: HomeLeaverLoginsDto | null;
}

export class HomeLastPayDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  name!: string;
  @ApiProperty({ format: 'date' })
  lastDay!: string;
  @ApiProperty({ format: 'date', description: 'When the last pay is due' })
  due!: string;
  @ApiProperty({ description: 'Whether a month is not paid yet. Otherwise only unused leave, notice pay or a gratuity can be open' })
  payOpen!: boolean;
}

export class HomeDebtDto {
  @ApiProperty({ format: 'uuid', description: 'It opens on the page Advances' })
  id!: string;
  @ApiProperty({ type: NamedDto })
  employee!: NamedDto;
  @ApiProperty({ enum: HrOwedKind })
  kind!: HrOwedKind;
  @ApiProperty({ type: String, nullable: true, example: '2026-11', description: 'In which it came up. Null for an advance' })
  month!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'The part of the pay, only with OTHER' })
  part!: string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'Only of an advance' })
  givenOn!: string | null;
  @ApiProperty({ example: '2870.45' })
  left!: string;
  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The last working day of somebody who has left. Null: they work here, and no month that is still to be paid takes a cut of the advance' })
  lastDay!: string | null;
}
export class HomeDebtsDto {
  @ApiProperty({ type: 'integer', description: 'How many there are' })
  count!: number;
  @ApiProperty({ type: [HomeDebtDto], description: 'At most 20 of them' })
  debts!: HomeDebtDto[];
}
export class HomePayslipsLeftDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({ example: '2026-12' })
  month!: string;
  @ApiProperty({ enum: PayrollRunType })
  type!: PayrollRunType;
  @ApiProperty({ description: "The Owner's own run, of which nobody else is told" })
  ownerOnly!: boolean;
  @ApiProperty({ type: NameListDto, description: 'Who still waits for a payslip of this run' })
  left!: NameListDto;
}

export class HomeDto {
  @ApiProperty({ format: 'date', example: '2026-12-24' })
  date!: string;
  @ApiProperty({ format: 'date-time' })
  at!: string;
  @ApiProperty({ type: HomeOwnerDto, nullable: true, description: 'Only for the Owner, who sees salaries and private details' })
  owner!: HomeOwnerDto | null;
  @ApiProperty({ description: 'Attendance is switched on, so GET /hr-home/today answers' })
  attendance!: boolean;
  @ApiProperty({ type: HomeSetupDto, nullable: true, description: 'Null when nothing is missing' })
  setup!: HomeSetupDto | null;
  @ApiProperty({ type: HomePeopleDto, nullable: true, description: 'Null for somebody who may not change staff records' })
  people!: HomePeopleDto | null;
  @ApiProperty({ type: HomePhoneAppDto, nullable: true, description: HIDDEN_BLOCK })
  phoneApp!: HomePhoneAppDto | null;
  @ApiProperty({ type: HomeDocumentsDto, nullable: true, description: HIDDEN_BLOCK })
  documents!: HomeDocumentsDto | null;
  @ApiProperty({ type: HomeNoticeDto, nullable: true, description: `${HIDDEN_BLOCK}: no version is in force` })
  notice!: HomeNoticeDto | null;
  @ApiProperty({ type: HomeNotReadyDto, nullable: true, description: HIDDEN_BLOCK })
  notReady!: HomeNotReadyDto | null;
  @ApiProperty({ type: [HomeLastPayDto], nullable: true, description: 'Whose last pay still needs somebody, the one that is due first at the top. Null without the right to see pay, or before the new payroll' })
  lastPays!: HomeLastPayDto[] | null;
  @ApiProperty({ type: HomeDebtsDto, nullable: true, description: 'What no monthly run takes by itself any more: what people owe who have left, and advances without a next cut. Null as with lastPays' })
  openDebts!: HomeDebtsDto | null;
  @ApiProperty({ type: [HomePayslipsLeftDto], nullable: true, description: 'Runs that are paid, and in which somebody has no payslip yet. Null as with lastPays' })
  payslipsLeft!: HomePayslipsLeftDto[] | null;
}
export class HomeAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: HomeDto })
  data!: HomeDto;
}

const SHOP = { message: 'Choose a shop from the list, or "none".' };
export class HomeTodayQueryDto {
  @ApiPropertyOptional({ description: 'Only people whose home shop this is today; "none": people without a shop' })
  @ValidateIf((_: unknown, value: unknown) => value !== undefined && value !== NO_SHOP)
  @IsUUID(undefined, SHOP)
  shopId?: string;
}

class CountsDto implements Counts {
  @ApiProperty({ type: 'integer', description: 'In now, or worked today' })
  in!: number;
  @ApiProperty({ type: 'integer', description: 'Part of `in`' })
  late!: number;
  @ApiProperty({ type: 'integer' })
  notIn!: number;
  @ApiProperty({ type: 'integer', nullable: true, description: 'Null while nobody has leave' })
  onLeave!: number | null;
  @ApiProperty({ type: 'integer' })
  startsLater!: number;
  @ApiProperty({ type: 'integer' })
  off!: number;
  @ApiProperty({ type: 'integer' })
  noShift!: number;
  @ApiProperty({ type: 'integer', description: 'HR marks their day' })
  hrMarks!: number;
}
class ShopCountsDto extends CountsDto {
  @ApiProperty({ type: AttendanceShopDto, nullable: true, description: 'Null: people without a shop' })
  shop!: AttendanceShopDto | null;
}
export class HomeTodayDto {
  @ApiProperty({ format: 'date', example: '2026-12-24' })
  date!: string;
  @ApiProperty({ format: 'date-time' })
  at!: string;
  @ApiProperty({ type: CountsDto, description: 'Everybody stands in exactly one number; late people are counted in `in`' })
  counts!: CountsDto;
  @ApiProperty({ type: 'integer', description: 'They work in a shop where attendance has not started, and are in no number' })
  notStarted!: number;
  @ApiProperty({ type: [ShopCountsDto], description: 'By the home shop of today' })
  shops!: ShopCountsDto[];
}
export class HomeTodayAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: HomeTodayDto })
  data!: HomeTodayDto;
}
