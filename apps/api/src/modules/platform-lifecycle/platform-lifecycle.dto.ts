import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BillingCycle } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

export const LIFECYCLE_ACTIONS = ['suspend', 'reactivate', 'plan', 'trial_extend'] as const;
export type LifecycleAction = (typeof LIFECYCLE_ACTIONS)[number];
export const ADMIN_PLANS = ['PRO', 'PLUS'] as const;

/** Every lifecycle change: why, and one id per dialog so a retry never applies it twice. */
export class LifecycleBase {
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

const optionalInt = (min: number, max: number) => (target: object, key: string) => {
  Type(() => Number)(target, key);
  IsOptional()(target, key);
  IsInt()(target, key);
  Min(min)(target, key);
  Max(max)(target, key);
};

/** An Enterprise customer's own limits, label and yearly price. A field left out means "as the plan". */
export class SetPlanOverrideDto extends LifecycleBase {
  @ApiPropertyOptional({ maxLength: 60, description: 'Shown instead of the plan name' })
  @IsOptional() @IsString() @MaxLength(60) label?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 10_000 }) @optionalInt(1, 10_000) maxUsers?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 1_000 }) @optionalInt(1, 1_000) maxShops?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 5_000_000 }) @optionalInt(1, 5_000_000) maxSkus?: number;
  @ApiPropertyOptional({ minimum: 0, maximum: 100 }) @optionalInt(0, 100) maxIntegrations?: number;

  @ApiPropertyOptional({ description: 'Agreed yearly price before GST, in paise (at least ₹1)' })
  @optionalInt(100, 2_000_000_000) agreedYearlyPaise?: number;

  @ApiPropertyOptional({ maxLength: 2000, description: 'Internal note: what was agreed and with whom' })
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class ClearPlanOverrideDto extends LifecycleBase {}

/** Unlock one feature for one shop. */
export class GrantFeatureDto extends LifecycleBase {
  @ApiProperty({ description: 'A plan feature key, such as einvoicing' })
  @IsString()
  @Matches(/^[a-z_]{2,40}$/)
  feature!: string;

  @ApiPropertyOptional({ description: 'When the grant ends (ISO date-time); left out = until revoked' })
  @IsOptional()
  @IsDateString()
  endsAt?: string;
}

export class RevokeFeatureDto extends LifecycleBase {}

class OfflineBillingDetailsDto {
  @IsOptional() @IsString() @MaxLength(150) legalName?: string;
  @IsOptional() @IsString() @MaxLength(15) gstin?: string;
  @IsOptional() @IsString() @MaxLength(2) stateCode?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
}

/** A payment that arrived by bank transfer. */
export class RecordOfflinePaymentDto extends LifecycleBase {
  @ApiProperty({ enum: ADMIN_PLANS }) @IsIn(ADMIN_PLANS) plan!: (typeof ADMIN_PLANS)[number];
  @ApiProperty({ enum: BillingCycle }) @IsIn(Object.values(BillingCycle)) billingCycle!: BillingCycle;

  @ApiProperty({ description: 'Amount received before GST, in paise' })
  @Type(() => Number) @IsInt() @Min(100) @Max(2_000_000_000) netPaise!: number;

  @ApiPropertyOptional({ description: 'GST percent; the server rate when left out', maximum: 28 })
  @optionalInt(0, 28) gstPercent?: number;

  @ApiProperty({ description: 'The bank reference (UTR) the customer quotes' })
  @IsString() @MinLength(3) @MaxLength(64) reference!: string;

  @ApiProperty({ description: 'The day the money arrived' })
  @IsDateString() receivedOn!: string;

  @ApiPropertyOptional({ type: OfflineBillingDetailsDto })
  @IsOptional() @ValidateNested() @Type(() => OfflineBillingDetailsDto) billingDetails?: OfflineBillingDetailsDto;
}

export const SWITCHOVER_STEPS = ['extend_ending_periods', 'extend_running_trials', 'cancel_open_checkouts', 'send_notice'] as const;
export type SwitchoverStep = (typeof SWITCHOVER_STEPS)[number];

/**
 * The one-time steps that go with turning the 2027 prices on for everyone. Each step can be run alone, and each
 * is safe to run again. Nothing is changed unless dryRun is false.
 */
export class PricingSwitchoverDto extends LifecycleBase {
  @ApiProperty({ enum: SWITCHOVER_STEPS, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(SWITCHOVER_STEPS, { each: true })
  steps!: SwitchoverStep[];

  @ApiProperty({ description: 'The day the notice goes (or went) out, YYYY-MM-DD. The new prices apply 30 days later; every paid period is extended to at least that day.' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  noticeOn!: string;

  @ApiPropertyOptional({ description: 'Default true: report what would change and change nothing' })
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

/** Release 13: an amount on one payment, in paise (a refund or credit note preview). */
export class RefundPreviewDto {
  @ApiProperty({ description: 'Amount in paise, GST included' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2_000_000_000)
  amountPaise!: number;
}

/** Records a refund made in Razorpay or by bank transfer. The Control Center never moves money. */
export class RecordRefundDto extends LifecycleBase {
  @ApiProperty({ description: 'Amount refunded in paise, GST included' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2_000_000_000)
  amountPaise!: number;

  @ApiProperty({ description: 'The Razorpay refund id (rfnd_…) for a card or UPI payment; the bank reference for a bank transfer' })
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  reference!: string;

  @ApiProperty({ description: 'The day the refund was made (YYYY-MM-DD, India time)' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  refundedOn!: string;
}

/** Issues a credit note against a payment's invoice. */
export class IssueCreditNoteDto extends LifecycleBase {
  @ApiProperty({ description: 'Amount to credit in paise, GST included' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2_000_000_000)
  amountPaise!: number;
}

/** Ends (a date today or earlier) or shortens the paid period. */
export class PeriodPreviewDto {
  @ApiProperty({ description: 'The new end of the paid period; today or earlier ends it now' })
  @IsDateString()
  endsAt!: string;
}

export class ChangePeriodDto extends LifecycleBase {
  @ApiProperty({ description: 'The new end of the paid period; today or earlier ends it now' })
  @IsDateString()
  endsAt!: string;

  @ApiProperty({ description: 'The paid-until date the preview showed; refused if it changed since' })
  @IsDateString()
  expectedEndsAt!: string;
}

export class RegisterQueryDto {
  @ApiProperty({ description: 'The month, YYYY-MM (India time)' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month!: string;
}
