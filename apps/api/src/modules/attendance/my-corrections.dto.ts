import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { HrRequestStatus, HrRequestTurn } from '@prisma/client';
import { IsNotEmpty, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';

/** What the HR app sends and gets about requests for a correction. */
const DAY = { minYear: 2000, message: 'Use a day like 2027-01-15.' };
const TIME = { message: 'Use a time like 09:30.' };
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;
const REASON = { message: 'Write why, with at most 500 letters.' };
const sent = (_: unknown, value: unknown) => value !== undefined;

export class AskCorrectionDto {
  @ApiProperty({ format: 'uuid', description: 'The app makes a new one for every request, and sends the same one when it tries a request again' })
  @IsUUID(undefined, { message: 'Send a key, a UUID made for this request.' })
  key!: string;

  @ApiProperty({ format: 'date', description: 'Today, or at most `correctionDays` of GET /hr/me/attendance back', example: '2026-12-24' })
  @IsCalendarDay(DAY)
  date!: string;

  @ApiPropertyOptional({ description: "HH:MM in the company's time zone. At least one of the two times; the other one stays as it is", example: '09:02' })
  @ValidateIf(sent)
  @Matches(HH_MM, TIME)
  checkIn?: string;

  @ApiPropertyOptional({ description: 'HH:MM; the first such time after the check-in', example: '19:05' })
  @ValidateIf(sent)
  @Matches(HH_MM, TIME)
  checkOut?: string;

  @ApiProperty({ maxLength: 500, description: 'The person who decides reads it' })
  @TidyText()
  @IsString(REASON)
  @IsNotEmpty(REASON)
  @MaxLength(500, REASON)
  reason!: string;
}

export class AskedTimesDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'Null: nothing is asked about it, so it stays as it is' })
  checkIn!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkOut!: string | null;
}

export class RecordedTimesDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The check-in that counted when the request was sent; null when there was none' })
  checkIn!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkOut!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The day was closed automatically with this time' })
  closedAt!: string | null;
}

/** The same for the app and for HR. */
export class AskedCorrectionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: AskedTimesDto })
  asked!: AskedTimesDto;

  @ApiProperty({ type: RecordedTimesDto })
  recorded!: RecordedTimesDto;

  @ApiProperty({ description: 'What the person wrote', example: 'The phone was empty' })
  reason!: string;

  @ApiProperty({ format: 'date-time' })
  askedAt!: string;
}

class DeciderDto {
  @ApiProperty({ enum: HrRequestTurn, description: 'MANAGER only while leave is switched on for the company' })
  as!: HrRequestTurn;

  @ApiProperty({ example: 'Meena Iyer', description: 'Empty when the login is gone' })
  name!: string;
}

export class MyCorrectionStepDto {
  @ApiProperty({ enum: ['SENT', 'MOVED', 'APPROVED', 'REJECTED', 'CANCELLED', 'UNDONE'], description: 'MOVED: somebody else has it from then on, see as. APPROVED before the last step: the yes of a manager, after which HR decides. CANCELLED: the person took it back. UNDONE: HR undid the correction later, so the times of before count again' })
  kind!: 'SENT' | 'MOVED' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'UNDONE';

  @ApiProperty({ format: 'date-time' })
  at!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Who did it; null for a step of the person, and for somebody who is gone' })
  by!: string | null;

  @ApiProperty({ type: String, enum: HrRequestTurn, nullable: true, description: 'As what they did it; of MOVED: who has it now' })
  as!: HrRequestTurn | null;

  @ApiProperty({ type: String, nullable: true, description: 'What the person who decided wrote. A rejection always has it' })
  comment!: string | null;
}

export class MyCorrectionDto extends AskedCorrectionDto {
  @ApiProperty({ format: 'date', example: '2026-12-24' })
  date!: string;

  @ApiProperty({ enum: HrRequestStatus, description: 'The answer that was given. When HR undid the correction later, the last step says so' })
  status!: HrRequestStatus;

  @ApiProperty({ type: DeciderDto, nullable: true, description: 'Who decides now; null once it is decided' })
  waitingFor!: DeciderDto | null;

  @ApiProperty({ type: [MyCorrectionStepDto], description: 'What has happened, oldest first' })
  steps!: MyCorrectionStepDto[];
}

class MyCorrectionsMetaDto {
  @ApiProperty({ format: 'date', description: 'The first day that the person can still ask about', example: '2026-12-17' })
  firstDay!: string;
}

/** The answers as they are sent, inside the usual envelope. */
export class MyCorrectionAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: MyCorrectionDto })
  data!: MyCorrectionDto;
}

export class MyCorrectionsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [MyCorrectionDto], description: 'Newest first' })
  data!: MyCorrectionDto[];

  @ApiProperty({ type: MyCorrectionsMetaDto })
  meta!: MyCorrectionsMetaDto;
}
