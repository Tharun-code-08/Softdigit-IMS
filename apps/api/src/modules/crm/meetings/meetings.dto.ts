import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyIsNone = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const given = (_: unknown, value: unknown) => value !== undefined;
const WEB_ADDRESS = { message: 'The link must be a web address that starts with http:// or https://' };

class MeetingParts {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(300) place?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Of a call' }) @IsOptional() @Transform(emptyIsNone) @Matches(/^https?:\/\/\S+$/, WEB_ADDRESS) @MaxLength(500) link?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'For the shop only' }) @IsOptional() @Transform(emptyIsNone) @IsString() @MaxLength(2000) note?: string | null;
  @ApiPropertyOptional({ description: 'The person themselves when left out' }) @ValidateIf(given) @IsUUID() hostId?: string;
  @ApiPropertyOptional({ type: [String] }) @ValidateIf(given) @IsArray() @ArrayMaxSize(20) @IsUUID(undefined, { each: true }) colleagueIds?: string[];
  @ApiPropertyOptional({ type: [String], description: 'People of the customer who come' }) @ValidateIf(given) @IsArray() @ArrayMaxSize(20) @IsUUID(undefined, { each: true }) contactIds?: string[];
  @ApiPropertyOptional({ description: 'Send the people of the customer an invitation by email' }) @IsOptional() @IsBoolean() invite?: boolean;
}

export class ChangeMeetingDto extends MeetingParts {
  @ApiPropertyOptional() @ValidateIf(given) @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(200) title?: string;
  @ApiPropertyOptional() @ValidateIf(given) @IsDateString() startsAt?: string;
  @ApiPropertyOptional() @ValidateIf(given) @IsInt() @Min(5) @Max(1440) minutes?: number;
}

/** A meeting stands alone, in a shop, or hangs on one record, which gives it its shop. */
export class AddMeetingDto extends MeetingParts {
  @ApiProperty() @Transform(trimmed) @IsString() @MinLength(1) @MaxLength(200) title!: string;
  @ApiProperty() @IsDateString() startsAt!: string;
  @ApiProperty() @IsInt() @Min(5) @Max(1440) minutes!: number;
  @ApiPropertyOptional() @IsOptional() @IsUUID() shopId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() leadId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() dealId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() contactId?: string;
}

export const MEETING_ENDS = ['HELD', 'NO_SHOW', 'CANCELLED', 'PLANNED'] as const;
export type MeetingEnd = (typeof MEETING_ENDS)[number];
export class FinishMeetingDto {
  @ApiProperty({ enum: MEETING_ENDS, description: 'PLANNED takes back a wrong answer' }) @IsIn(MEETING_ENDS) state!: MeetingEnd;
  @ApiPropertyOptional() @IsOptional() @Transform(trimmed) @IsString() @MaxLength(2000) outcome?: string;
}

export class MeetingAboutDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() leadId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() dealId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() contactId?: string;
}
export class MeetingListDto extends MeetingAboutDto {
  @ApiPropertyOptional({ description: 'Without a record: meetings from this moment on' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
}
