import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';
import { CHECK_IN_WAYS, type CheckInWay } from './check-in-rule';
import { AttendanceShopDto } from './punches.dto';

const SHOPS = { message: 'Choose shops from the list, each one once.' };

/** Every field must be sent. */
export class SetCheckInRuleDto {
  @ApiProperty({ enum: CHECK_IN_WAYS, description: 'HR_MARKS: HR enters the days. NOT_NEEDED: present on every working day' })
  @IsIn(CHECK_IN_WAYS, { message: 'Choose PHONE, HR_MARKS or NOT_NEEDED.' })
  way!: CheckInWay;

  @ApiProperty({ type: [String], format: 'uuid', maxItems: 200, description: 'Allowed besides the home shop, which always is; empty unless the way is PHONE' })
  @IsArray(SHOPS)
  @ArrayMaxSize(200, { message: 'Choose at most 200 shops.' })
  @ArrayUnique(SHOPS)
  @IsUUID(undefined, { each: true, ...SHOPS })
  shopIds!: string[];

  @ApiProperty({ description: 'Also outside the shop; false unless the way is PHONE' })
  @IsBoolean({ message: 'Choose yes or no.' })
  outside!: boolean;

  @ApiProperty({ format: 'date', description: 'From the first day of last month to one year ahead; a second rule for the same day replaces the first', example: '2027-01-04' })
  @IsCalendarDay({ message: 'Use a day like 2027-01-15.' })
  from!: string;

  @ApiProperty({ maxLength: 500, example: 'Field staff' })
  @TidyText()
  @IsString({ message: 'Write why.' })
  @IsNotEmpty({ message: 'Write why.' })
  @MaxLength(500, { message: 'The reason can have at most 500 letters.' })
  reason!: string;
}

export class PersonCheckInRuleDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: CHECK_IN_WAYS })
  way!: CheckInWay;

  @ApiProperty({ type: [AttendanceShopDto], description: 'Allowed besides the home shop, by name' })
  shops!: AttendanceShopDto[];

  @ApiProperty({ description: 'Also outside the shop' })
  outside!: boolean;

  @ApiProperty({ format: 'date', description: 'The first day', example: '2027-01-04' })
  from!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null without the right to change it', example: 'Field staff' })
  reason!: string | null;
}

export class PersonCheckInRulesDto {
  @ApiProperty({ type: PersonCheckInRuleDto, nullable: true, description: 'The one that holds today; null: nobody has set one, and the person checks in by phone' })
  now!: PersonCheckInRuleDto | null;

  @ApiProperty({ type: [PersonCheckInRuleDto], description: 'Later ones, soonest first' })
  coming!: PersonCheckInRuleDto[];

  @ApiProperty({ type: [PersonCheckInRuleDto], description: 'Before the one of today, from the first day of last month on, oldest first: each ends a new rule that starts before it' })
  earlier!: PersonCheckInRuleDto[];

  @ApiProperty({ description: 'Then HR marks the days, whatever the rules say' })
  under18!: boolean;

  @ApiProperty({ description: 'Without a birth date nobody is treated as under 18' })
  birthDateKnown!: boolean;

  @ApiProperty({ type: AttendanceShopDto, nullable: true, description: 'The home shop of today' })
  homeShop!: AttendanceShopDto | null;
}

export class PersonCheckInRulesAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PersonCheckInRulesDto })
  data!: PersonCheckInRulesDto;
}

export class PersonCheckInRuleAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PersonCheckInRuleDto })
  data!: PersonCheckInRuleDto;
}

class CheckInRuleTakenBackDto {
  @ApiProperty({ example: true })
  ok!: boolean;
}

export class CheckInRuleTakenBackAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: CheckInRuleTakenBackDto })
  data!: CheckInRuleTakenBackDto;
}
