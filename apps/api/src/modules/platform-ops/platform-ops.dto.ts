import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ReasonedChangeDto } from '../platform/platform-change.dto';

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
