import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { ReasonedChangeDto } from '../platform/platform-change.dto';
import { PHONE_SECTIONS } from '../platform-notifications/phone-switches';

export { ReasonedChangeDto };

export class PauseQueueDto extends ReasonedChangeDto {
  @ApiProperty({ description: 'The queue name typed again, to confirm' })
  @IsString()
  @MaxLength(100)
  confirm!: string;
}

export class AcknowledgeAlertDto {
  @ApiProperty({ minLength: 3, maxLength: 500, description: 'What you are doing about it' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  note!: string;
}

export class AlertRulesDto extends ReasonedChangeDto {
  @ApiProperty({ minimum: 1, maximum: 12 }) @IsInt() @Min(1) @Max(12) sustainChecks!: number;
  @ApiProperty({ minimum: 5, maximum: 1440 }) @IsInt() @Min(5) @Max(1440) cooldownMinutes!: number;
  @ApiProperty({ description: 'Every rule, as { enabled, threshold }; checked against each rule range' })
  @IsObject()
  rules!: Record<string, { enabled: boolean; threshold: number }>;
}

export class HistoryQueryDto {
  @ApiPropertyOptional({ default: 24, minimum: 1, maximum: 336 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(336)
  hours?: number;
}

export class FailedJobsQueryDto {
  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class JobFailuresQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) @Matches(/^[a-z0-9:_-]+$/i) queue?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() companyId?: string;
  @ApiPropertyOptional({ default: 7, minimum: 1, maximum: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days?: number;
  @ApiPropertyOptional({ description: 'The id of the last row of the previous page' }) @IsOptional() @IsUUID() cursor?: string;
}

export class AlertsQueryDto {
  @ApiPropertyOptional({ enum: ['live', 'resolved', 'all'], default: 'live' })
  @IsOptional()
  @IsIn(['live', 'resolved', 'all'])
  status?: 'live' | 'resolved' | 'all';
}

/** Release 12: who is paged for a critical alert and how often it repeats. */
export class PagerSettingsDto extends ReasonedChangeDto {
  @ApiProperty({ type: [String], description: 'Up to 5 email addresses' })
  @IsString({ each: true })
  @MaxLength(254, { each: true })
  emails!: string[];

  @ApiProperty({ type: [String], description: 'Up to 5 WhatsApp numbers with country code, like +919876543210' })
  @IsString({ each: true })
  @Matches(/^\+[1-9]\d{7,14}$/, { each: true })
  whatsappNumbers!: string[];

  @ApiProperty({ minimum: 5, maximum: 240 })
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(240)
  repeatMinutes!: number;
}

/** A release recorded by hand: a phone or desktop release, or a server deploy that sets no APP_VERSION. */
export class AddReleaseDto extends ReasonedChangeDto {
  @ApiProperty({ example: '2.4.0' })
  @IsString()
  @Matches(/^[A-Za-z0-9._+-]{1,80}$/)
  version!: string;

  @ApiPropertyOptional({ example: 'a1b2c3d' })
  @IsOptional()
  @Matches(/^[0-9a-f]{7,40}$/)
  commitSha?: string;

  @ApiProperty({ maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  notes!: string;
}

export class PhoneSwitchDto {
  @ApiProperty({ enum: [...PHONE_SECTIONS] })
  @IsIn(PHONE_SECTIONS)
  section!: string;

  @ApiPropertyOptional({ example: '2.4.0', description: 'Off for builds older than this; empty for every build' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  below?: string | null;
}

/** The sections of the phone app that are off. The list replaces the stored one: a section left out is on again. */
export class PhoneSwitchesDto extends ReasonedChangeDto {
  @ApiProperty({ type: [PhoneSwitchDto] })
  @IsArray()
  @ArrayMaxSize(PHONE_SECTIONS.length)
  @ValidateNested({ each: true })
  @Type(() => PhoneSwitchDto)
  switches!: PhoneSwitchDto[];
}

/** The lowest app versions still served; empty for no minimum. */
export class MinVersionsDto extends ReasonedChangeDto {
  @ApiPropertyOptional({ example: '2.4.0' })
  @IsOptional()
  @IsString()
  android?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ios?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  desktop?: string | null;
}
