import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { IsCalendarDay } from '../../common/dto/is-calendar-day.decorator';
import { HrSetupAnswer, TidyText } from '../hr-setup/hr-setup.dto';

const LONGEST = 20_000;
const TEXT = { message: 'Send plain text.' };
const TOO_LONG = { message: 'Use at most 20,000 characters.' };
const CONTACT = { message: 'Use at most 150 letters.' };
const DAY = { message: 'Use a day like 2027-01-15.' };

/** One kind of line end, and no spaces around it, so that two texts that look the same are the same. */
const PlainText = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/\0/g, '').trim() : value));
const PlainTextOrNull = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/\0/g, '').trim() || null : (value ?? null)));

class NoticeTextDto {
  @ApiProperty({ maxLength: LONGEST, description: 'Plain text. A line that starts with "# " is a heading; [[ ]] marks what is still to fill in' })
  @PlainText()
  @IsString(TEXT)
  @MaxLength(LONGEST, TOO_LONG)
  text!: string;

  @ApiProperty({ type: String, nullable: true, maxLength: LONGEST })
  @PlainTextOrNull()
  @IsOptional()
  @IsString(TEXT)
  @MaxLength(LONGEST, TOO_LONG)
  textTamil!: string | null;

  @ApiProperty({ maxLength: LONGEST, description: 'What the bank account is used for. When it changes, everybody is asked for the yes again' })
  @PlainText()
  @IsString(TEXT)
  @MaxLength(LONGEST, TOO_LONG)
  bankText!: string;

  @ApiProperty({ type: String, nullable: true, maxLength: LONGEST })
  @PlainTextOrNull()
  @IsOptional()
  @IsString(TEXT)
  @MaxLength(LONGEST, TOO_LONG)
  bankTextTamil!: string | null;

  @ApiProperty({ maxLength: 150, description: 'Whom people can ask, and complain to', example: 'Meena Raman' })
  @TidyText()
  @IsString(TEXT)
  @MaxLength(150, CONTACT)
  contactName!: string;

  @ApiProperty({ maxLength: 150, description: 'A phone number or an email address', example: '+91 90000 00161' })
  @TidyText()
  @IsString(TEXT)
  @MaxLength(150, CONTACT)
  contactReach!: string;
}
export type NoticeText = NoticeTextDto;

/** The draft may be saved unfinished. */
export class SaveNoticeDraftDto extends NoticeTextDto {
  @ApiPropertyOptional({ type: 'integer', nullable: true, description: 'The version of the draft that was opened, null when there was none. Another one now: CHANGED_MEANWHILE' })
  @IsOptional()
  @IsInt({ message: 'Send the version of the draft.' })
  version?: number | null;
}

export class PublishNoticeDto {
  @ApiProperty({ format: 'date', description: 'The first day: today up to one year ahead', example: '2027-01-15' })
  @IsCalendarDay(DAY)
  from!: string;

  @ApiPropertyOptional({ type: 'integer', description: 'The version of the draft that was read. Another one now: CHANGED_MEANWHILE' })
  @IsOptional()
  @IsInt({ message: 'Send the version of the draft.' })
  version?: number;
}

export const NOTICE_STATES = ['NOT_YET', 'READ', 'NOT_AGREED', 'NO_BANK_YES', 'BANK_NO'] as const;
export type NoticePeopleState = (typeof NOTICE_STATES)[number];

export class ListNoticePeopleDto {
  @ApiPropertyOptional({ enum: NOTICE_STATES, description: 'NOT_YET, READ and NOT_AGREED: the version in force. NO_BANK_YES: never asked or answered. BANK_NO: refused or taken back' })
  @IsOptional()
  @IsIn(NOTICE_STATES, { message: 'Choose one of the answers.' })
  state?: NoticePeopleState;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Choose a shop from the list.' })
  shopId?: string;

  @ApiPropertyOptional({ maxLength: 100, description: 'A part of the name' })
  @TidyText()
  @IsOptional()
  @IsString(TEXT)
  @MaxLength(100, { message: 'Search for at most 100 letters.' })
  search?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Load the list again.' })
  cursor?: string;

  @ApiPropertyOptional({ type: 'integer', default: 20, maximum: 100 })
  @IsOptional()
  @IsInt({ message: 'Ask for 1 to 100 people.' })
  @Min(1, { message: 'Ask for 1 to 100 people.' })
  @Max(100, { message: 'Ask for 1 to 100 people.' })
  take?: number;
}

export const BANK_ANSWERS = ['YES', 'NO'] as const;
export type BankAnswer = (typeof BANK_ANSWERS)[number];
export const NOTICE_ANSWERS = ['READ', 'NOT_AGREED'] as const;
export type NoticeAnswer = (typeof NOTICE_ANSWERS)[number];

export class SignedOnPaperDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, { message: 'Choose an employee.' })
  employeeId!: string;

  @ApiProperty({ format: 'uuid', description: 'The version that was signed' })
  @IsUUID(undefined, { message: 'Choose the version that was signed.' })
  noticeId!: string;

  @ApiProperty({ description: 'True: signed that they have read the notice' })
  @IsBoolean({ message: 'Say true or false.' })
  notice!: boolean;

  @ApiProperty({ enum: BANK_ANSWERS, nullable: true, description: 'What they signed about the bank account, null for nothing' })
  @IsOptional()
  @IsIn(BANK_ANSWERS, { message: 'Choose yes or no.' })
  bank!: BankAnswer | null;

  @ApiProperty({ format: 'date', description: 'The day of the signature', example: '2027-01-15' })
  @IsCalendarDay(DAY)
  signedOn!: string;
}

export class NoticeDraftDto extends NoticeTextDto {
  @ApiProperty({ type: 'integer', description: 'Goes up with every change' })
  version!: number;
}

export class NoticeDto extends NoticeTextDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'integer', example: 2 })
  version!: number;

  @ApiProperty({ type: 'integer', description: 'Goes up only when the bank text changed; a yes belongs to it' })
  bankVersion!: number;

  @ApiProperty({ format: 'date', description: 'The first day', example: '2027-01-15' })
  from!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Null when the login does not exist any more' })
  publishedBy!: string | null;

  @ApiProperty({ format: 'date-time' })
  publishedAt!: string;
}

export class NoticeOverviewDto {
  @ApiProperty({ type: NoticeDraftDto, nullable: true })
  draft!: NoticeDraftDto | null;

  @ApiProperty({ type: NoticeDto, nullable: true, description: 'The version in force' })
  current!: NoticeDto | null;

  @ApiProperty({ type: NoticeDto, nullable: true, description: 'The one that has not started' })
  coming!: NoticeDto | null;

  @ApiProperty({ type: [NoticeDto], description: 'Newest first' })
  earlier!: NoticeDto[];
}

export class NoticePersonDto {
  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty({ example: 'Priya Raman' })
  name!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Main shop' })
  shop!: string | null;

  @ApiProperty({ enum: NOTICE_ANSWERS, nullable: true, description: 'The answer to the version in force' })
  answer!: NoticeAnswer | null;

  @ApiProperty({ type: 'integer', nullable: true, description: 'The version of the last answer, which can be another one' })
  version!: number | null;

  @ApiProperty({ type: String, format: 'date', nullable: true, description: 'The day of the last answer; on paper the day of the signature' })
  at!: string | null;

  @ApiProperty({ enum: ['APP', 'PAPER'], nullable: true })
  how!: 'APP' | 'PAPER' | null;

  @ApiProperty({ enum: BANK_ANSWERS, nullable: true, description: 'The answer to the present bank text' })
  bank!: BankAnswer | null;

  @ApiProperty({ description: 'Whether any bank detail is saved. False for a person whose pay is hidden from the reader' })
  hasAccount!: boolean;
}

class NoticeAvailableDto {
  @ApiProperty({ description: 'Whether the privacy notice is switched on for the company' })
  available!: boolean;

  @ApiProperty({ description: 'Whether a new bank account needs the yes of the person now' })
  bankYesNeeded!: boolean;
}

export class NoticeAvailableAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: NoticeAvailableDto })
  data!: NoticeAvailableDto;
}

export class NoticeOverviewAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: NoticeOverviewDto })
  data!: NoticeOverviewDto;
}

export class NoticeDraftAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: NoticeDraftDto })
  data!: NoticeDraftDto;
}

export class NoticeAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: NoticeDto })
  data!: NoticeDto;
}

export class NoticePersonAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: NoticePersonDto })
  data!: NoticePersonDto;
}

class NoticePeopleMetaDto {
  @ApiProperty({ type: String, nullable: true })
  nextCursor!: string | null;

  @ApiProperty({ type: 'integer' })
  limit!: number;

  @ApiProperty()
  hasMore!: boolean;
}

export class NoticePeopleAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [NoticePersonDto] })
  data!: NoticePersonDto[];

  @ApiProperty({ type: NoticePeopleMetaDto })
  meta!: NoticePeopleMetaDto;
}
