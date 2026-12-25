import { ApiProperty } from '@nestjs/swagger';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { CHECK_IN_WAYS, type CheckInWay } from './check-in-rule';
import { AttendanceDayDto, AttendanceShopDto } from './punches.dto';

const DAY = { minYear: 2000, message: 'Use a day like 2027-01-15.' };

export class ListMyDaysDto {
  @ApiProperty({ format: 'date', description: 'Days before the joining day are left out', example: '2026-12-01' })
  @IsCalendarDay(DAY)
  from!: string;

  @ApiProperty({ format: 'date', description: 'Included; at most 62 days in all. Days more than 7 days ahead are left out', example: '2026-12-31' })
  @IsCalendarDay(DAY)
  to!: string;
}

export class CheckInShopDto extends AttendanceShopDto {
  @ApiProperty({ type: Number, nullable: true, description: 'Null until HR has set where the shop is; so is the longitude', example: 13.0827 })
  latitude!: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 80.2707 })
  longitude!: number | null;

  @ApiProperty({ type: 'integer', description: 'Metres around the location that count as in the shop', example: 100 })
  radius!: number;
}

export class MyAttendanceDto {
  @ApiProperty({ format: 'date-time' })
  serverTime!: string;

  @ApiProperty({ enum: CHECK_IN_WAYS, description: 'Today, as everything here but the days. HR_MARKS: the app asks for neither location nor camera' })
  way!: CheckInWay;

  @ApiProperty({ type: [CheckInShopDto], description: 'Where the person may check in, the home shop first' })
  shops!: CheckInShopDto[];

  @ApiProperty({ description: 'The person may check in anywhere' })
  canCheckInOutside!: boolean;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 31, description: 'How many days before today the person can still ask HR to correct', example: 7 })
  correctionDays!: number;

  @ApiProperty({ type: [AttendanceDayDto], description: 'From yesterday to 7 days ahead, without days before the joining day' })
  days!: AttendanceDayDto[];
}

/** The answers as they are sent, inside the usual envelope. */
export class MyAttendanceAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyAttendanceDto })
  data!: MyAttendanceDto;
}

export class MyDaysAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [AttendanceDayDto] })
  data!: AttendanceDayDto[];
}
