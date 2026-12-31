import { Inject, Injectable, Logger } from '@nestjs/common';
import { AiModelRole, AiUsagePurpose } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformHealthService } from '../agent-platform/ai/platform-health.service';
import type { AiCallUsage, AiProvider } from '../agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../agent-platform/ai/provider/ai-provider.token';
import { AiGuardrailsService } from '../agent-platform/ai/usage/ai-guardrails.service';
import { allowanceDayStart, allowanceMonthStart } from '../agent-platform/ai/usage/india-time';
import { callCostMicros, isPriced, microsToCents } from '../agent-platform/ai/usage/model-cost';
import { UsageLimitService } from '../agent-platform/ai/usage/usage-limit.service';
import { AiSettingsService } from '../agent-platform/settings/ai-settings.service';

const TIMEOUT_MS = 20_000;
/** Questions of one company in a day, of every kind together, so that one busy day does not use up the month. */
export const companyADay = (monthly: number) => Math.max(40, Math.ceil(monthly / 10));

export type Question<T> = {
  companyId: string;
  shopId: string | null;
  leadId: string | null;
  /** For the limits and the cost per shop. */
  kind: 'JUDGE' | 'CHAT' | 'ASSIST';
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  attempts: number;
  parse: (text: string) => T | null;
};
/** `away`: the model could not be reached. A null answer without it: it answered in another shape every time. */
export type Answer<T> = { answer: T | null; away: boolean };

/** Every question the CRM puts to the model: one way in, with the platform's limits, no tools, and a count of it. */
@Injectable()
export class CrmModelService {
  private readonly logger = new Logger(CrmModelService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    private readonly settings: AiSettingsService,
    private readonly guardrails: AiGuardrailsService,
    private readonly usage: UsageLimitService,
    private readonly health: PlatformHealthService,
  ) {}

  /** Questions of this company so far, this month and today. */
  async used(companyId: string, now: Date): Promise<{ month: number; day: number }> {
    const since = (from: Date) => this.prisma.crmAiRun.count({ where: { companyId, createdAt: { gte: from } } });
    return { month: await since(allowanceMonthStart(now)), day: await since(allowanceDayStart(now)) };
  }

  async hasRoom(companyId: string, monthly: number, now: Date): Promise<boolean> {
    const { month, day } = await this.used(companyId, now);
    return month < monthly && day < companyADay(monthly);
  }

  /** The company's model, or null when it is not to be asked just now. */
  async ready(companyId: string): Promise<string | null> {
    const model = (await this.settings.forCompany(companyId)).models.intent;
    if (!this.provider.isConfigured() || !isPriced(model)) return null;
    return (await this.guardrails.gate(AiUsagePurpose.CRM, companyId)).allowed ? model : null;
  }

  async ask<T>({ companyId, shopId, leadId, kind, model, system, user, maxTokens, attempts, parse }: Question<T>): Promise<Answer<T>> {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const admission = this.health.acquire('ai_provider');
      if (!admission.allowed) return { answer: null, away: true };
      const calls: AiCallUsage[] = [];
      let answer: T | null = null;
      let away = false;
      try {
        const result = await this.provider.runConversation({
          model,
          system,
          maxTokens,
          history: [],
          userMessage: user,
          tools: [],
          executeTool: async () => ({ content: 'No tools are available.', isError: true }),
          maxToolRounds: 0,
          timeoutMs: TIMEOUT_MS,
          onUsage: (usage) => calls.push(usage),
        });
        this.health.recordSuccess('ai_provider', admission);
        answer = parse(result.text);
      } catch (error) {
        this.health.recordFailure('ai_provider', admission);
        this.logger.warn(`The model did not answer a ${kind} question for company ${companyId}: ${error instanceof Error ? error.message : String(error)}`);
        away = true;
      }
      await this.count({ companyId, shopId, leadId, kind, model }, calls, answer === null);
      if (away || answer !== null) return { answer, away };
    }
    return { answer: null, away: false };
  }

  /** What was asked, for the limits, for SoftDigit's spend and for the cost per shop. */
  private async count({ companyId, shopId, leadId, kind, model }: Pick<Question<unknown>, 'companyId' | 'shopId' | 'leadId' | 'kind' | 'model'>, calls: AiCallUsage[], failed: boolean): Promise<void> {
    let [inputTokens, outputTokens, costMicros] = [0, 0, 0];
    for (const call of calls) {
      const cost = callCostMicros(call.model, call);
      inputTokens += call.inputTokens;
      outputTokens += call.outputTokens;
      costMicros += cost.micros;
      await this.usage.record({
        companyId, userId: null, conversationId: null, model: call.model, provider: call.provider, purpose: AiUsagePurpose.CRM, role: AiModelRole.INTENT,
        inputTokens: call.inputTokens, outputTokens: call.outputTokens, cacheReadTokens: call.cacheReadTokens, cacheWrite5mTokens: call.cacheWrite5mTokens, cacheWrite1hTokens: call.cacheWrite1hTokens,
        costMicros: cost.micros, costCents: microsToCents(cost.micros), estimated: call.estimated || cost.estimated, attempt: call.attempt, round: call.round, toolDurationMs: null, toolErrors: 0, failed,
      });
    }
    await this.prisma.crmAiRun.create({ data: { companyId, shopId, leadId, kind, model, inputTokens, outputTokens, costMicros: BigInt(Math.round(costMicros)), failed } });
  }
}
