import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';

export const USER_STATES = ['locked', 'mfa_on', 'mfa_off', 'inactive'] as const;
export type UserState = (typeof USER_STATES)[number];

export class ListUsersQueryDto {
  @ApiPropertyOptional({ description: 'Part of a name or email address' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: USER_STATES })
  @IsOptional()
  @IsIn(USER_STATES)
  state?: UserState;

  @ApiPropertyOptional({ description: 'Only people with a membership in this company' })
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;

  @IsOptional()
  @IsUUID()
  cursor?: string;
}

/** Every account action: why, and one id per dialog so a retry never applies it twice. */
export class UserActionDto {
  @ApiProperty({ minLength: 3, maxLength: 500, description: 'Why; kept on the audit trail, never sent to the person' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ description: 'Made once when the dialog opens; a repeat returns the first result' })
  @IsUUID()
  requestId!: string;
}

export class ResetMfaDto extends UserActionDto {
  @ApiProperty({ description: "The person's email address, typed to confirm" })
  @IsString()
  @MaxLength(320)
  confirmEmail!: string;
}

export const SUPPORT_SESSION_FILTERS = ['active', 'pending', 'recent'] as const;

export class ListSupportSessionsQueryDto {
  @ApiPropertyOptional({ enum: SUPPORT_SESSION_FILTERS, description: 'active: approved or active and not expired; pending: awaiting the tenant; recent: everything, newest first' })
  @IsOptional()
  @IsIn(SUPPORT_SESSION_FILTERS)
  status?: (typeof SUPPORT_SESSION_FILTERS)[number];

  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional({ description: "Only the signed-in admin's own sessions" })
  @IsOptional()
  @IsIn(['true', 'false'])
  mine?: 'true' | 'false';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;

  @IsOptional()
  @IsUUID()
  cursor?: string;
}

/** Durations offered for support access, in minutes: short by design. */
export const SUPPORT_DURATIONS = [30, 60, 120, 240] as const;

export class RequestSupportSessionDto {
  @IsUUID()
  companyId!: string;

  @ApiProperty({ maxLength: 500, description: 'What the access is for; shown to the tenant' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  purpose!: string;

  @ApiProperty({ maxLength: 2000, description: 'Why it is needed; shown to the tenant administrator who approves it' })
  @IsString()
  @MinLength(3)
  @MaxLength(2000)
  justification!: string;

  @ApiProperty({ enum: SUPPORT_DURATIONS })
  @Type(() => Number)
  @IsIn(SUPPORT_DURATIONS)
  durationMinutes!: (typeof SUPPORT_DURATIONS)[number];

  @IsUUID()
  requestId!: string;
}

export class EndSupportSessionDto {
  @ApiProperty({ minLength: 3, maxLength: 500 })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
