import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SupportPriority, SupportStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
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

export class CannedRepliesDto {
  @ApiProperty({ type: [CannedReplyDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CannedReplyDto)
  replies!: CannedReplyDto[];
}
