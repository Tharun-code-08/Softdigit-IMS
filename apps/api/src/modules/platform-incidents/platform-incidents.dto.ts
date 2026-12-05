import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ReasonedChangeDto } from '../platform/platform-change.dto';

export const SEVERITIES = ['SEV1', 'SEV2', 'SEV3'] as const;
export const STATUSES = ['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED'] as const;
export const SCOPES = ['ALL', 'TENANTS'] as const;
/** What an incident or maintenance window can affect: the health components and the product areas customers see. */
export const SERVICES = ['api', 'web', 'admin', 'database', 'redis', 'queues', 'storage', 'email', 'ai_provider', 'sign_in', 'billing', 'support', 'mobile', 'integrations', 'other'] as const;
export type IncidentStatus = (typeof STATUSES)[number];

/** One id per dialog: a repeat returns the first result. */
export class RequestIdDto {
  @ApiProperty()
  @IsUUID()
  requestId!: string;
}

export class IncidentsQueryDto {
  @IsOptional()
  @IsIn(['active', 'resolved', 'all'])
  status?: 'active' | 'resolved' | 'all';

  @IsOptional()
  @IsUUID()
  cursor?: string;
}

class ScopeFields extends RequestIdDto {
  @ApiProperty({ enum: SERVICES, isArray: true })
  @IsArray()
  @ArrayMaxSize(SERVICES.length)
  @IsIn(SERVICES as unknown as string[], { each: true })
  services!: string[];

  @ApiProperty({ enum: SCOPES })
  @IsIn(SCOPES as unknown as string[])
  scope!: (typeof SCOPES)[number];

  @ApiPropertyOptional({ description: 'Affected workspaces when scope is TENANTS', type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  companyIds?: string[];
}

export class CreateIncidentDto extends ScopeFields {
  @ApiProperty({ maxLength: 200 })
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ enum: SEVERITIES })
  @IsIn(SEVERITIES as unknown as string[])
  severity!: (typeof SEVERITIES)[number];

  @ApiPropertyOptional({ maxLength: 1000, description: 'Plain-language customer impact; internal until published' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  impactSummary?: string;

  @ApiPropertyOptional({ description: 'When the problem began; defaults to now (or the alert start)' })
  @IsOptional()
  @IsDateString()
  startedAt?: string;

  @ApiPropertyOptional({ description: 'Create from this operations alert: links it and takes its start time' })
  @IsOptional()
  @IsUUID()
  alertId?: string;

  @ApiPropertyOptional({ description: 'Owner; defaults to the admin creating it' })
  @IsOptional()
  @IsUUID()
  ownerId?: string;
}

export class EditIncidentDto extends ScopeFields {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @IsIn(SEVERITIES as unknown as string[])
  severity!: (typeof SEVERITIES)[number];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  impactSummary?: string;

  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class AssignIncidentDto extends RequestIdDto {
  @IsUUID()
  ownerId!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  responderIds?: string[];

  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class IncidentStatusDto extends RequestIdDto {
  @IsIn(STATUSES as unknown as string[])
  status!: IncidentStatus;

  @ApiPropertyOptional({ description: 'Internal timeline note; never shown to customers' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  note?: string;

  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class IncidentNoteDto extends RequestIdDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}

export class IncidentLinksDto extends RequestIdDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  alertIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  conversationIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @Matches(/^[A-Za-z0-9._-]{8,100}$/, { each: true, message: 'A diagnostic id is a request id: 8 to 100 letters, digits, dots, dashes or underscores.' })
  diagnosticIds?: string[];
}

export class PublishUpdateDto extends RequestIdDto {
  @ApiProperty({ maxLength: 1000, description: 'Exactly what affected customers will read' })
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  body!: string;

  @ApiProperty({ description: 'Must be true: the admin confirms this text is written for customers' })
  @IsBoolean()
  customerVisible!: boolean;
}

export class IncidentReviewDto extends RequestIdDto {
  @IsString()
  @MinLength(10)
  @MaxLength(4000)
  summary!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(4000)
  rootCause!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(4000)
  contributingFactors!: string;

  @ApiProperty({ description: 'The review version being edited; 0 for a new review' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;
}

export class IncidentActionDto extends RequestIdDto {
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  title!: string;

  @IsUUID()
  ownerId!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dueOn is a date (YYYY-MM-DD).' })
  dueOn!: string;
}

export class IncidentActionStateDto extends RequestIdDto {
  @IsBoolean()
  done!: boolean;
}

export class MaintenanceQueryDto {
  @IsOptional()
  @IsIn(['upcoming', 'past', 'all'])
  when?: 'upcoming' | 'past' | 'all';
}

export class ScheduleMaintenanceDto extends ReasonedChangeDto {
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @ApiProperty({ maxLength: 1000, description: 'What affected customers will read in the banner' })
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  message!: string;

  @IsArray()
  @ArrayMaxSize(SERVICES.length)
  @IsIn(SERVICES as unknown as string[], { each: true })
  services!: string[];

  @IsIn(SCOPES as unknown as string[])
  scope!: (typeof SCOPES)[number];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  companyIds?: string[];

  @IsDateString()
  startsAt!: string;

  @IsDateString()
  endsAt!: string;
}

export { ReasonedChangeDto };
