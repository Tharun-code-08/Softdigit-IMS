import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { Allow, IsInt, IsNotEmpty, IsString, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { RULE_KEYS, type RuleKey } from './company-rules';

const WHY = { message: 'Write why.' };
const VERSION = { message: 'Reload the page and try again.' };
const VALUE = { oneOf: [{ type: 'string' }, { type: 'integer' }, { type: 'object', properties: { remind: { type: 'integer' }, toHr: { type: 'integer' }, tellOwner: { type: 'integer' } } }], nullable: true };

export class TakeBackHrSettingDto {
  @ApiPropertyOptional({ type: 'integer', minimum: 0, description: 'The version the page was opened with. Without it nobody checks whether somebody else changed the setting since' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @Type(() => Number)
  @IsInt(VERSION)
  @Min(0, VERSION)
  version?: number;
}

/** Every field but the version must be sent. */
export class SetHrSettingDto {
  @ApiProperty({
    ...VALUE, example: 'ACCEPT',
    description: 'NEW_PHONE: FLAG or ACCEPT. HR_CONTACT: a userId of GET /hr-settings/contacts, or null for the Owner. FORGOTTEN_CHECK_OUT: CLOSE or LEAVE_OPEN. CORRECTION_DAYS: a whole number from 1 to 31. LEAVE_YEAR_START: a month, 1 to 12. LEAVE_FROM: the first of a month, such as 2027-01-01, from last month to one year ahead. NOT_ENOUGH_LEAVE: UNPAID or REFUSE. DECIDES_LEAVE, DECIDES_CORRECTION and DECIDES_PERMISSION: MANAGER, HR_ONLY or MANAGER_THEN_HR. PERMISSION_LIMITS: { longestMinutes, perMonth }, 15 to 240 and 1 to 31. UNANSWERED: { remind, toHr, tellOwner }, whole days up to 30, each larger than the one before. CLOSE_FROM: the first of a month, from last month to one year ahead. DAYS_FROM: TYPED, or ATTENDANCE with month close. ONE_DAY_PAY: MONTH_DAYS or WORKING_DAYS. CUT_LATE: true or false. PAY_DAY: a whole number from 1 to 5, from 4 on with ATTENDANCE. PAYROLL_APPROVAL: OWNER, HR or OWNER_ALL',
  })
  @Allow()
  value!: unknown;

  @ApiProperty({
    format: 'date', example: '2027-01-15',
    description: 'The first day: today or up to one year ahead. HR_CONTACT, LEAVE_YEAR_START, LEAVE_FROM, CLOSE_FROM and PAYROLL_APPROVAL: always today. DAYS_FROM, ONE_DAY_PAY, CUT_LATE and PAY_DAY: the first of a month, from 2026-10-01 to 12 months ahead; once a run of the new payroll is finished, not in the past and after its month',
  })
  @IsCalendarDay({ minYear: 2000, message: 'Use a day like 2027-01-15.' })
  from!: string;

  @ApiProperty({ maxLength: 500, example: 'Everybody gets a new phone' })
  @TidyText()
  @IsString(WHY)
  @IsNotEmpty(WHY)
  @MaxLength(500, { message: 'The reason can have at most 500 letters.' })
  reason!: string;

  @ApiPropertyOptional({ type: 'integer', minimum: 0, description: 'The version the page was opened with. Without it nobody checks whether somebody else changed the setting since' })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsInt(VERSION)
  @Min(0, VERSION)
  version?: number;
}

export class HrSettingLineDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Null: the start value, which holds until somebody sets another one' })
  id!: string | null;

  @ApiProperty(VALUE)
  value!: unknown;

  @ApiProperty({ description: 'The value in words', example: 'Flag its check-ins until HR approves the phone' })
  text!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The first day', example: '2027-01-15' })
  from!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'Meena Iyer' })
  by!: string | null;

  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;
}

export class HrSettingDto {
  @ApiProperty({ enum: RULE_KEYS })
  key!: RuleKey;

  @ApiProperty({ type: 'integer', description: 'Goes up with every change' })
  version!: number;

  @ApiProperty({ type: HrSettingLineDto, description: 'The one that holds today' })
  now!: HrSettingLineDto;

  @ApiProperty({ type: [HrSettingLineDto], description: 'Later ones, soonest first' })
  coming!: HrSettingLineDto[];

  @ApiProperty({ type: [HrSettingLineDto], description: 'Before the one of today, newest first, at most 20' })
  earlier!: HrSettingLineDto[];

  @ApiProperty({ enum: ['HR', 'OWNER', 'NOBODY'], description: 'NOBODY: it cannot change any more, because something hangs on it. LEAVE_YEAR_START and LEAVE_FROM once anybody has a balance, CLOSE_FROM once a month is closed' })
  whoMayChange!: 'HR' | 'OWNER' | 'NOBODY';

  @ApiProperty({ type: String, enum: ['CONTACT_NOT_VALID'], nullable: true, description: 'CONTACT_NOT_VALID: the named person no longer works for HR, and the Owner stands for them' })
  problem!: 'CONTACT_NOT_VALID' | null;
}

export class HrContactDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty({ example: 'Meena Iyer' })
  name!: string;

  @ApiProperty({ enum: ['OWNER', 'HR'] })
  role!: 'OWNER' | 'HR';
}

export class HrSettingAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: HrSettingDto })
  data!: HrSettingDto;
}

export class HrSettingsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [HrSettingDto] })
  data!: HrSettingDto[];
}

export class HrContactsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [HrContactDto] })
  data!: HrContactDto[];
}
