import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '@/prisma/prisma.service';
import type { AiRole } from '../ai/provider/ai-provider.interface';
import { pricedModels, hasPrice } from '../ai/usage/model-cost';
import { isValidTimeZone } from '../ai/usage/quota-window';

export type ResolvedAiSettings = {
  provider: string;
  models: Record<AiRole, string>;
  featureFlags: Record<string, boolean>;
  dailyRequestLimit: number | null;
  monthlyTokenLimit: number | null;
  monthlyCostCentsLimit: number | null;
  systemPrompt: string | null;
  promptVersion: number;
  /** IANA zone for quota day/month boundaries (defaults: tenant → env → UTC). */
  timezone: string;
};

const DEFAULT_FEATURE_FLAGS: Record<string, boolean> = {
  stock: true,
  sales: true,
  purchase: true,
};

/**
 * Per-tenant AI configuration. A missing AiSettings row means "platform
 * defaults" (from env config) — upgrading a model for everyone is an env
 * change; per-tenant overrides live on the row. No model id is hardcoded in
 * behavior code (PR-6 #21: reasoning defaults to AI_MODEL; the fast/
 * summarization + escalation roles default to AI_FAST_MODEL when set).
 */
@Injectable()
export class AiSettingsService {
  private readonly logger = new Logger(AiSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Versioned default mapping (PR-6 #21): reasoning runs on the platform's
   * primary model; the CHEAP/faster model (AI_FAST_MODEL) serves summarization
   * and the (currently unused) escalation role — a summary never needs the
   * strongest model, and routing it off the expensive one is the single
   * biggest ongoing cost saving.
   */
  async forCompany(companyId: string): Promise<ResolvedAiSettings> {
    const row = await this.prisma.aiSettings.findUnique({ where: { companyId } });
    const flagsRow =
      row?.featureFlags && typeof row.featureFlags === 'object' && !Array.isArray(row.featureFlags)
        ? (row.featureFlags as Record<string, boolean>)
        : {};
    const defaultModel = this.config.getOrThrow<string>('AI_MODEL');
    const fastModel = this.config.get<string>('AI_FAST_MODEL')?.trim() || defaultModel;
    const timezone = row?.timezone ?? this.config.get<string>('AI_QUOTA_TIMEZONE') ?? 'UTC';
    if (!isValidTimeZone(timezone)) {
      this.logger.error(
        `Invalid quota timezone "${timezone}" for company ${companyId} — falling back to UTC`,
      );
    }
    const reasoningModel = row?.reasoningModel ?? defaultModel;
    if (!hasPrice(reasoningModel)) {
      this.logger.warn(
        `Reasoning model "${reasoningModel}" has no pricing entry: cost limits cannot meter it. Add it to model-cost.ts.`,
      );
    }
    const intentModel = row?.intentModel ?? fastModel;
    if (!hasPrice(intentModel)) {
      this.logger.warn(
        `Fast/intent model "${intentModel}" has no pricing entry. Add it to model-cost.ts.`,
      );
    }
    return {
      provider: row?.provider ?? 'deepseek',
      models: {
        intent: intentModel,
        reasoning: reasoningModel,
        escalation: row?.escalationModel ?? fastModel,
      },
      featureFlags: { ...DEFAULT_FEATURE_FLAGS, ...flagsRow },
      dailyRequestLimit: row?.dailyRequestLimit ?? this.numberOrNull('AI_DAILY_REQUEST_LIMIT'),
      monthlyTokenLimit: row?.monthlyTokenLimit ?? this.numberOrNull('AI_MONTHLY_TOKEN_LIMIT'),
      monthlyCostCentsLimit:
        row?.monthlyCostCentsLimit ?? this.numberOrNull('AI_MONTHLY_COST_CENTS_LIMIT'),
      systemPrompt: row?.systemPrompt ?? null,
      promptVersion: row?.promptVersion ?? 0,
      timezone: isValidTimeZone(timezone) ? timezone : 'UTC',
    };
  }

  /**
   * Versioned system-prompt update: the previous body is preserved in
   * AiPromptHistory, so rollback = writing an older version's body back.
   */
  async updateSystemPrompt(companyId: string, body: string, updatedBy?: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.aiSettings.findUnique({ where: { companyId } });
      const nextVersion = (current?.promptVersion ?? 0) + 1;
      await tx.aiPromptHistory.create({
        data: { companyId, version: nextVersion, body, createdById: updatedBy ?? null },
      });
      return tx.aiSettings.upsert({
        where: { companyId },
        create: { companyId, systemPrompt: body, promptVersion: nextVersion },
        update: { systemPrompt: body, promptVersion: nextVersion },
      });
    });
  }

  /** Upsert provider/model/flag/budget settings for a company. */
  async updateSettings(
    companyId: string,
    patch: {
      provider?: string;
      intentModel?: string;
      reasoningModel?: string;
      escalationModel?: string;
      featureFlags?: Record<string, boolean>;
      dailyRequestLimit?: number | null;
      monthlyTokenLimit?: number | null;
      monthlyCostCentsLimit?: number | null;
      /** IANA zone for quota boundaries; null resets to the platform default. */
      timezone?: string | null;
    },
  ) {
    if (typeof patch.timezone === 'string' && !isValidTimeZone(patch.timezone)) {
      throw new BadRequestException(`Invalid timezone "${patch.timezone}"`);
    }
    this.assertTenantSettingsAllowed(patch);
    return this.prisma.aiSettings.upsert({
      where: { companyId },
      create: { companyId, ...patch },
      update: patch,
    });
  }

  /** List all historical system-prompt versions for a company. */
  async promptHistory(companyId: string) {
    return this.prisma.aiPromptHistory.findMany({
      where: { companyId },
      orderBy: { version: 'desc' },
      select: { version: true, body: true, createdAt: true, createdById: true },
    });
  }

  /**
   * Tenants run on the platform's API key, so they may pick only models the
   * platform prices and may only tighten (never raise) platform-wide limits.
   * An unpriced model meters at zero cost — approving one would be a direct
   * cost-limit bypass (#6). The platform's own default is exempt: it is the
   * floor every tenant already starts on.
   */
  private assertTenantSettingsAllowed(patch: {
    intentModel?: string;
    reasoningModel?: string;
    escalationModel?: string;
    dailyRequestLimit?: number | null;
    monthlyTokenLimit?: number | null;
    timezone?: string | null;
  }) {
    const allowed = new Set(pricedModels());
    const platformDefault = this.config.get<string>('AI_MODEL')?.trim();
    if (platformDefault) allowed.add(platformDefault);
    for (const model of [patch.intentModel, patch.reasoningModel, patch.escalationModel]) {
      if (model !== undefined && !allowed.has(model)) {
        throw new BadRequestException(
          `Model "${model}" is not available or has no pricing. Allowed: ${[...allowed].join(', ')}`,
        );
      }
    }
    const caps: Array<[keyof typeof patch, string]> = [
      ['dailyRequestLimit', 'AI_DAILY_REQUEST_LIMIT'],
      ['monthlyTokenLimit', 'AI_MONTHLY_TOKEN_LIMIT'],
    ];
    for (const [field, envKey] of caps) {
      const cap = this.numberOrNull(envKey);
      const value = patch[field];
      if (cap !== null && typeof value === 'number' && value > cap) {
        throw new BadRequestException(`${field} cannot exceed the platform limit of ${cap}`);
      }
    }
  }

  private numberOrNull(key: string): number | null {
    const value = Number(this.config.get(key));
    return Number.isFinite(value) && value > 0 ? value : null;
  }
}
