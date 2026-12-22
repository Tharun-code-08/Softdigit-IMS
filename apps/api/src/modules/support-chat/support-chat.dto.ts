import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SupportHelpStatus, SupportPriority, SupportStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { MESSAGE_MAX, NOTE_MAX } from './support-config';
import { SUPPORT_CATEGORIES, SUPPORT_QUEUES } from './support-admin.service';

export class SupportMessageDto {
  @ApiProperty({ description: "The app's id for this message (a UUID). Send the same one when retrying it." })
  @IsUUID()
  clientKey!: string;

  @ApiProperty({ maxLength: MESSAGE_MAX })
  @IsString()
  @MinLength(1)
  @MaxLength(MESSAGE_MAX)
  body!: string;
}

export class SupportAfterQueryDto {
  @ApiPropertyOptional({ description: 'Id of the last message the client has' })
  @IsOptional()
  @IsUUID()
  after?: string;
}

export class SupportReadDto {
  @ApiProperty({ description: 'Id of the newest message the person has seen' })
  @IsUUID()
  messageId!: string;
}

export class SupportRatingDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class SupportListQueryDto {
  @ApiPropertyOptional({ enum: SUPPORT_QUEUES })
  @IsOptional()
  @IsIn(SUPPORT_QUEUES)
  queue?: (typeof SUPPORT_QUEUES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional({ description: 'Only conversations whose latest escalation went to this team' })
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiPropertyOptional({ enum: SupportStatus })
  @IsOptional()
  @IsIn(Object.values(SupportStatus))
  status?: SupportStatus;

  @ApiPropertyOptional({ enum: SupportPriority })
  @IsOptional()
  @IsIn(Object.values(SupportPriority))
  priority?: SupportPriority;

  @ApiPropertyOptional({ enum: SUPPORT_CATEGORIES })
  @IsOptional()
  @IsIn(SUPPORT_CATEGORIES)
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class SupportNoteDto {
  @ApiProperty({ maxLength: NOTE_MAX })
  @IsString()
  @MinLength(1)
  @MaxLength(NOTE_MAX)
  body!: string;
}

export class SupportUpdateDto {
  @ApiPropertyOptional({ enum: SupportPriority })
  @IsOptional()
  @IsIn(Object.values(SupportPriority))
  priority?: SupportPriority;

  @ApiPropertyOptional({ enum: SUPPORT_CATEGORIES, nullable: true })
  @IsOptional()
  @IsIn([...SUPPORT_CATEGORIES, null])
  category?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  tags?: string[];
}

export class SupportAssignDto {
  @ApiProperty({ nullable: true, description: 'A platform admin user id, or null to unassign' })
  @IsOptional()
  @IsUUID()
  assigneeId!: string | null;

  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class SupportResolveDto {
  @ApiPropertyOptional({ enum: SUPPORT_CATEGORIES })
  @IsOptional()
  @IsIn(SUPPORT_CATEGORIES)
  resolutionCategory?: string;

  @ApiPropertyOptional({ description: 'Was the assistant’s initial answer right? Null says "unsaid"' })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  botWasRight?: boolean | null;

  @ApiPropertyOptional({ maxLength: 500, description: 'What the real cause was, for the learning loop' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  rootCause?: string;
}

/** The customer's 👍/👎 on one bot reply, with an optional note (a wrong-answer report, or a missing step). */
export class SupportFeedbackDto {
  @ApiProperty()
  @Type(() => Boolean)
  @IsBoolean()
  helpful!: boolean;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CannedReplyDto {
  @ApiProperty()
  @IsString()
  @MaxLength(64)
  id!: string;

  @ApiProperty({ maxLength: 80 })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  title!: string;

  @ApiProperty({ maxLength: MESSAGE_MAX })
  @IsString()
  @MinLength(1)
  @MaxLength(MESSAGE_MAX)
  body!: string;
}

export class SupportHelpStatusQueryDto {
  @ApiPropertyOptional({ enum: SupportHelpStatus })
  @IsOptional()
  @IsIn(Object.values(SupportHelpStatus))
  status?: SupportHelpStatus;
}

/** The knowledge-base editor's save. Content checks live in validateHelpInput; here only the shapes are enforced. */
export class SupportHelpSaveDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 40 })
  @IsOptional()
  @IsString()
  category!: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  keywords?: string[];

  @ApiPropertyOptional({ nullable: true, maxLength: 300 })
  @IsOptional()
  @IsString()
  summary!: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  steps?: string[];

  @ApiPropertyOptional({ enum: SupportHelpStatus })
  @IsOptional()
  @IsIn(Object.values(SupportHelpStatus))
  status?: SupportHelpStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  sortOrder?: number;

  @ApiPropertyOptional({ description: 'The citation id (letters, numbers, dashes); derived from the title when omitted', maxLength: 60 })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  slug?: string;
}

export class CannedRepliesDto {
  @ApiProperty({ type: [CannedReplyDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CannedReplyDto)
  replies!: CannedReplyDto[];
}
