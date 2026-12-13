import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { LEARNED_MODES, type LearnedMode } from '../agent-platform/free-answers/free-answer-controls.service';
import { BUDGET_MAX_CENTS, type TenantAiMode } from '../agent-platform/ai/usage/ai-guardrails.service';

export const AI_USAGE_DAYS = [7, 30, 90] as const;
export const AI_USAGE_MAX_DAYS = 366;

/** A range of whole UTC days (`from` and `to` inclusive), or `days` back from now as before. */
export class AiUsageQueryDto {
  @ApiPropertyOptional({ enum: AI_USAGE_DAYS, default: 30, description: 'Days back from now; ignored when from and to are given' })
  @IsOptional()
  @Type(() => Number)
  @IsIn(AI_USAGE_DAYS)
  days?: (typeof AI_USAGE_DAYS)[number];

  @ApiPropertyOptional({ example: '2026-11-01', description: 'First day (UTC), inclusive' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30', description: 'Last day (UTC), inclusive' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;
}

/** Why, and one id per dialog, for every change. */
class ReasonedChangeDto {
  @ApiProperty({ minLength: 3, maxLength: 500, description: 'Why; kept on the platform audit trail' })
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ description: 'Made once when the dialog opens; a repeat returns the first result' })
  @IsUUID()
  requestId!: string;
}

const budget = () => [ValidateIf((_: unknown, v: unknown) => v !== null), IsInt(), Min(0), Max(BUDGET_MAX_CENTS)];
const apply = (decorators: PropertyDecorator[]): PropertyDecorator => (target, key) => decorators.forEach((d) => d(target, key));

/** The whole set of platform AI controls (a full replacement: send every field). Budgets are US cents per month. */
export class AiControlsDto extends ReasonedChangeDto {
  @ApiProperty() @IsBoolean() assistantStopped!: boolean;
  @ApiProperty() @IsBoolean() supportStopped!: boolean;

  @ApiProperty({ nullable: true, description: 'All AI purposes; null for no cap' })
  @apply(budget())
  globalBudgetCents!: number | null;

  @ApiProperty({ nullable: true, description: 'Tenant assistant (in-app and WhatsApp); null for no cap' })
  @apply(budget())
  assistantBudgetCents!: number | null;

  @ApiProperty({ nullable: true, description: 'Support bot; null keeps SUPPORT_AI_MONTHLY_CAP_CENTS' })
  @apply(budget())
  supportBudgetCents!: number | null;

  @ApiProperty({ minimum: 1, maximum: 10_000, description: 'Questions per day for a workspace in reduced service' })
  @IsInt()
  @Min(1)
  @Max(10_000)
  reducedDailyRequests!: number;

  @ApiProperty({ description: 'Answer with the backup provider first (needs AI_FALLBACK_PROVIDER)' })
  @IsBoolean()
  preferBackup!: boolean;
}

export class FreeAnswerControlsDto extends ReasonedChangeDto {
  @ApiProperty({ description: 'false sends every question to the model' })
  @IsBoolean()
  enabled!: boolean;

  @ApiProperty({ enum: LEARNED_MODES, nullable: true, description: 'Stored model answers; null keeps FREE_ANSWER_CACHE_MODE' })
  @ValidateIf((_: unknown, v: unknown) => v !== null)
  @IsIn(LEARNED_MODES)
  learned!: LearnedMode | null;

  @ApiProperty({ description: 'Share answers several workspaces agree on' })
  @IsBoolean()
  sharing!: boolean;
}

export class RetireAnswerDto extends ReasonedChangeDto {}

export const TENANT_AI_MODES: TenantAiMode[] = ['normal', 'reduced', 'paused'];

export class TenantAiControlDto extends ReasonedChangeDto {
  @ApiProperty({ enum: TENANT_AI_MODES, description: 'reduced: no photos or PDFs, and a daily question cap; paused: no assistant' })
  @IsIn(TENANT_AI_MODES)
  mode!: TenantAiMode;

  @ApiProperty({ nullable: true, description: "US cents per month for this tenant's assistant; null for no platform cap" })
  @apply(budget())
  monthlyCostCentsLimit!: number | null;
}
