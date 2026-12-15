import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';

export const OVERVIEW_RANGES = [7, 30, 90] as const;

export class OverviewRangeQueryDto {
  @ApiPropertyOptional({ enum: OVERVIEW_RANGES, default: 30, description: 'Days back from now' })
  @IsOptional()
  @Type(() => Number)
  @IsIn(OVERVIEW_RANGES)
  days?: (typeof OVERVIEW_RANGES)[number];
}

export class PlatformAuditQueryDto {
  @ApiPropertyOptional({ description: 'Platform action, such as platform_feature_flag_set' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z_]{1,64}$/)
  platformAction?: string;

  @ApiPropertyOptional({ description: 'The admin who acted' })
  @IsOptional()
  @IsUUID()
  adminId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiPropertyOptional({ enum: ['success', 'denied', 'failed'] })
  @IsOptional()
  @IsIn(['success', 'denied', 'failed'])
  outcome?: 'success' | 'denied' | 'failed';

  @ApiPropertyOptional({ description: 'ISO date or time, inclusive' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'ISO date or time; a bare date includes that whole day (UTC)' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ default: 50, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  take?: number;
}

export const HEALTH_FILTERS = ['at_risk', 'engaged', 'trial'] as const;

export class HealthQueryDto {
  @ApiPropertyOptional({ enum: HEALTH_FILTERS, default: 'at_risk' })
  @IsOptional()
  @IsIn(HEALTH_FILTERS)
  filter?: (typeof HEALTH_FILTERS)[number];
}

export class FunnelQueryDto {
  @ApiPropertyOptional({ minimum: 2, maximum: 26, default: 8, description: 'Weeks of sign-ups, newest last' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2)
  @Max(26)
  weeks?: number;
}
