import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BillingCycle } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';

export const LIFECYCLE_ACTIONS = ['suspend', 'reactivate', 'plan', 'trial_extend'] as const;
export type LifecycleAction = (typeof LIFECYCLE_ACTIONS)[number];
export const ADMIN_PLANS = ['PRO', 'PLUS'] as const;

/** Every lifecycle change: why, and one id per dialog so a retry never applies it twice. */
class LifecycleBase {
  @ApiProperty({ minLength: 3, maxLength: 500, description: 'Why; kept on the audit trail' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ description: 'Made once when the dialog opens; a repeat returns the first result' })
  @IsUUID()
  requestId!: string;
}

export class SuspendDto extends LifecycleBase {
  @ApiProperty({ description: "The tenant's company code, typed to confirm" })
  @IsString()
  @MaxLength(100)
  confirmCode!: string;
}

export class ReactivateDto extends LifecycleBase {}

export class ChangePlanDto extends LifecycleBase {
  @ApiProperty({ enum: ADMIN_PLANS })
  @IsIn(ADMIN_PLANS)
  plan!: (typeof ADMIN_PLANS)[number];

  @ApiProperty({ enum: BillingCycle })
  @IsIn(Object.values(BillingCycle))
  billingCycle!: BillingCycle;

  @ApiPropertyOptional({ description: 'Required for a trial or lapsed tenant: the complimentary paid-until date (1-366 days ahead)' })
  @IsOptional()
  @IsDateString()
  complimentaryUntil?: string;
}

export class ExtendTrialDto extends LifecycleBase {
  @ApiProperty({ minimum: 1, maximum: 90 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days!: number;
}

export class PreviewDto {
  @ApiProperty({ enum: LIFECYCLE_ACTIONS })
  @IsIn(LIFECYCLE_ACTIONS)
  action!: LifecycleAction;

  @ApiPropertyOptional({ enum: ADMIN_PLANS })
  @IsOptional()
  @IsIn(ADMIN_PLANS)
  plan?: (typeof ADMIN_PLANS)[number];

  @ApiPropertyOptional({ enum: BillingCycle })
  @IsOptional()
  @IsIn(Object.values(BillingCycle))
  billingCycle?: BillingCycle;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  complimentaryUntil?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days?: number;
}

export class NoteDto {
  @ApiProperty({ minLength: 1, maxLength: 2000 })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  body!: string;
}

export class RevenueQueryDto {
  @ApiPropertyOptional({ default: 12, minimum: 1, maximum: 24 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(24)
  months?: number;
}
