import { Inject, Injectable, Logger } from '@nestjs/common';
import { AiModelRole, AiUsagePurpose, type Prisma } from '@prisma/client';
import { ModuleAccessService } from '../../common/config/module-access.service';
import { isCompanySuspended } from '../../common/auth/company-suspension';
import { TenantContext } from '../../common/tenant/tenant-context';
import { DEFAULT_TIME_ZONE, calendarDateIn, toDateOnly } from '../../common/utils/business-date';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformHealthService } from '../agent-platform/ai/platform-health.service';
import type { AiCallUsage, AiProvider } from '../agent-platform/ai/provider/ai-provider.interface';
import { AI_PROVIDER } from '../agent-platform/ai/provider/ai-provider.token';
import { AiGuardrailsService } from '../agent-platform/ai/usage/ai-guardrails.service';
import { allowanceDayStart, allowanceMonthStart } from '../agent-platform/ai/usage/india-time';
import { callCostMicros, isPriced, microsToCents } from '../agent-platform/ai/usage/model-cost';
import { UsageLimitService } from '../agent-platform/ai/usage/usage-limit.service';
import { AiSettingsService } from '../agent-platform/settings/ai-settings.service';
import { CrmSetupService } from '../crm/setup/crm-setup.service';
import { judgementPrompt, parseJudgement, PROMPT_VERSION, type Enquiry, type Judgement } from './judgement';
import { marksOf, pointsOf, temperatureOf } from './scoring';

/** Leads of one company taken in one turn, so that a company with many does not hold up the others. */
const PER_TURN = 20;
/** Calls to the model, retries counted: for one lead in a day, and for a company in a day. */
const LEAD_A_DAY = 6;
const companyADay = (monthly: number) => Math.max(40, Math.ceil(monthly / 10));
const TIMEOUT_MS = 20_000;
const MINUTE = 60_000;
/** While a lead is being judged nobody else takes it; after a crash it comes up again. */
const HELD_MS = 10 * MINUTE;
const NOT_NOW_MS = 15 * MINUTE;
const OPEN = ['NEW', 'WORKING', 'QUALIFIED'] as const;

type Due = { id: string; companyId: string };
/** Null: there is nothing to ask and nothing to wait for. A time: try again then. */
type Next = Date | null;

/**
 * The first judgement of a lead by the AI (#1093). The model only says what it sees; code counts the points,
 * and nothing here writes a status, gives a lead to anybody or sends a message. The model gets no tools.
 */
@Injectable()
export class CrmJudgeService {
  private readonly logger = new Logger(CrmJudgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    private readonly settings: AiSettingsService,
    private readonly guardrails: AiGuardrailsService,
    private readonly usage: UsageLimitService,
    private readonly health: PlatformHealthService,
    private readonly setups: CrmSetupService,
    private readonly modules: ModuleAccessService,
  ) {}

  async sweep(now = new Date()): Promise<void> {
    const companies = await TenantContext.runWithSystemAccess(async () => await this.prisma.crmLead.groupBy({ by: ['companyId'], where: { aiDueAt: { lte: now } } }));
    for (const { companyId } of companies) {
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
        const due = await this.prisma.crmLead.findMany({ where: { companyId, aiDueAt: { lte: now } }, orderBy: { aiDueAt: 'asc' }, take: PER_TURN, select: { id: true, companyId: true } });
        for (const lead of due) await this.take(lead, now).catch((error: unknown) => this.logger.warn(`Lead ${lead.id} was not judged: ${error instanceof Error ? error.message : String(error)}`));
      });
    }
  }

  private async take({ id, companyId }: Due, now: Date): Promise<void> {
    const held = new Date(now.getTime() + HELD_MS);
    const mine = await this.prisma.crmLead.updateMany({ where: { id, aiDueAt: { lte: now } }, data: { aiDueAt: held } });
    if (mine.count === 0) return;
    const next = await this.judge(id, companyId, now);
    // A message that came in meanwhile set a new time: that one stays.
    await this.prisma.crmLead.updateMany({ where: { id, aiDueAt: held }, data: { aiDueAt: next } });
  }

  private async judge(id: string, companyId: string, now: Date): Promise<Next> {
    const { document: setup } = await this.setups.live(companyId);
    if (!setup.features.aiScore || !(await this.modules.isEnabled(companyId, null, 'crm')) || (await isCompanySuspended(this.prisma, companyId))) return null;
    const lead = await this.prisma.crmLead.findFirst({
      where: { id, companyId, statusKind: { in: [...OPEN] } },
      select: { shopId: true, need: true, budget: true, neededBy: true, answers: true, contact: { select: { organisation: { select: { gstin: true } } } } },
    });
    if (!lead) return null;

    const since = (from: Date, more: Prisma.CrmAiRunWhereInput = {}) => this.prisma.crmAiRun.count({ where: { companyId, createdAt: { gte: from }, ...more } });
    const [month, day, ofLead] = [await since(allowanceMonthStart(now)), await since(allowanceDayStart(now)), await since(allowanceDayStart(now), { leadId: id })];
    const { monthlyRuns } = setup.ai;
    // The month is used up: the lead stays "not judged" rather than waiting in the queue for weeks.
    if (month >= monthlyRuns) return null;
    const left = Math.min(2, monthlyRuns - month, companyADay(monthlyRuns) - day, LEAD_A_DAY - ofLead);
    if (left <= 0) return new Date(now.getTime() + 24 * 60 * MINUTE);

    const notNow = new Date(now.getTime() + NOT_NOW_MS);
    const model = (await this.settings.forCompany(companyId)).models.intent;
    if (!this.provider.isConfigured() || !isPriced(model)) return notNow;
    if (!(await this.guardrails.gate(AiUsagePurpose.CRM, companyId)).allowed) return notNow;

    const messages = await this.prisma.crmMessage.findMany({
      where: { companyId, period: { leadId: id }, status: { not: 'FAILED' }, body: { not: '' } },
      orderBy: { at: 'desc' },
      take: 20,
      select: { direction: true, body: true },
    });
    const timeZone = (await companyTimeZone(this.prisma, companyId)) ?? DEFAULT_TIME_ZONE;
    const enquiry: Enquiry = {
      about: setup.ai.about,
      today: toDateOnly(calendarDateIn(now, timeZone)).toISOString().slice(0, 10),
      need: lead.need,
      budget: lead.budget?.toString() ?? null,
      neededBy: lead.neededBy?.toISOString().slice(0, 10) ?? null,
      answers: Object.fromEntries(Object.entries((lead.answers ?? {}) as Record<string, unknown>).map(([key, value]) => [key, String(value)])),
      messages: messages.reverse().map(({ direction, body }) => ({ from: direction === 'IN' ? 'person' : 'shop', text: body })),
    };
    const prompt = judgementPrompt(enquiry);
    for (let attempt = 0; attempt < left; attempt += 1) {
      const admission = this.health.acquire('ai_provider');
      if (!admission.allowed) return notNow;
      const calls: AiCallUsage[] = [];
      let judgement: Judgement | null = null;
      try {
        const result = await this.provider.runConversation({
          model,
          system: prompt.system,
          maxTokens: 500,
          history: [],
          userMessage: prompt.user,
          tools: [],
          executeTool: async () => ({ content: 'No tools are available.', isError: true }),
          maxToolRounds: 0,
          timeoutMs: TIMEOUT_MS,
          onUsage: (usage) => calls.push(usage),
        });
        this.health.recordSuccess('ai_provider', admission);
        judgement = parseJudgement(result.text);
      } catch (error) {
        this.health.recordFailure('ai_provider', admission);
        this.logger.warn(`The model did not answer for lead ${id}: ${error instanceof Error ? error.message : String(error)}`);
        await this.count(companyId, lead.shopId, id, model, calls, true);
        return notNow;
      }
      await this.count(companyId, lead.shopId, id, model, calls, !judgement);
      if (judgement) {
        const points = pointsOf(judgement.signals, setup.scoring.points);
        const marks = marksOf(judgement, lead.contact.organisation?.gstin ?? null, setup.ai.marks);
        await this.keep(companyId, id, { points, temperature: temperatureOf(points, setup.scoring), marks }, judgement, model);
        return null;
      }
    }
    // Twice not in the asked shape: it stays "not judged" until something new comes in.
    return null;
  }

  private async keep(companyId: string, leadId: string, scored: { points: number; temperature: ReturnType<typeof temperatureOf>; marks: string[] }, judgement: Judgement, model: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM crm_leads WHERE id = ${leadId}::uuid FOR UPDATE`;
      const lead = await tx.crmLead.findUniqueOrThrow({ where: { id: leadId }, select: { verify: true } });
      await tx.crmLeadScore.create({
        data: { companyId, leadId, ...scored, reason: judgement.reason, signals: judgement.signals, facts: judgement.facts, model, promptVersion: PROMPT_VERSION },
      });
      // What a person found on a call is not undone by the AI.
      const unchecked = lead.verify === null || lead.verify === 'PENDING';
      await tx.crmLead.update({
        where: { id: leadId },
        data: { temperature: scored.temperature, points: scored.points, ...(unchecked ? { marks: scored.marks, verify: scored.marks.length > 0 ? 'PENDING' : null } : {}) },
      });
    });
  }

  /** What was asked, for the limits, for SoftDigit's spend and for the cost per shop. */
  private async count(companyId: string, shopId: string | null, leadId: string, model: string, calls: AiCallUsage[], failed: boolean): Promise<void> {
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
    await this.prisma.crmAiRun.create({ data: { companyId, shopId, leadId, kind: 'JUDGE', model, inputTokens, outputTokens, costMicros: BigInt(Math.round(costMicros)), failed } });
  }
}
