import { SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export const TENANT_STATES = ['working', 'suspended', 'inactive', 'complimentary', 'at_risk'] as const;
export const TENANT_SORTS = ['created', 'name', 'trial_end', 'paid_until'] as const;

export class SetDraftModuleDto {
  /** `null` inherits (registry default, or the company value for a shop row). */
  @IsOptional()
  @IsBoolean()
  enabled?: boolean | null;

  @IsObject()
  config!: Record<string, unknown>;

  /** Current revision of the draft row; omit only when creating the row. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision?: number;
}

export class ResetDraftModuleQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision?: number;
}

export class PublishConfigDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedBaseVersion!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ListTenantsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  take?: number;

  @IsOptional()
  @IsUUID()
  cursor?: string;

  @IsOptional()
  @IsIn(Object.values(SubscriptionPlan))
  plan?: SubscriptionPlan;

  @IsOptional()
  @IsIn(Object.values(SubscriptionStatus))
  status?: SubscriptionStatus;

  /** working: open to its users; suspended: by a platform admin; inactive: deleted; complimentary: plan granted free; at_risk: the daily health check marked it at risk. */
  @IsOptional()
  @IsIn(TENANT_STATES)
  state?: (typeof TENANT_STATES)[number];

  /** Trials ending within this many days (from now). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  trialEndingDays?: number;

  /** created (newest first), name, trial_end (soonest first, trials with a date only), paid_until (soonest first, with a date only). */
  @IsOptional()
  @IsIn(TENANT_SORTS)
  sort?: (typeof TENANT_SORTS)[number];
}

export class EffectiveConfigQueryDto {
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsUUID()
  shopId?: string;
}

export class ConfigAuditQueryDto {
  @IsIn(['config'])
  type!: 'config';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  take?: number;

  @IsOptional()
  @IsUUID()
  cursor?: string;
}
