import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isCompanySuspended } from '../../common/auth/company-suspension';
import { ModuleAccessService } from '../../common/config/module-access.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { DEFAULT_TIME_ZONE, calendarDateIn, toDateOnly } from '../../common/utils/business-date';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { allowanceDayStart, allowanceMonthStart } from '../agent-platform/ai/usage/india-time';
import { CrmSetupService } from '../crm/setup/crm-setup.service';
import { judgementPrompt, parseJudgement, PROMPT_VERSION, type Enquiry, type Judgement } from './judgement';
import { CrmModelService } from './model.service';
import { marksOf, pointsOf, temperatureOf } from './scoring';

/** Leads of one company taken in one turn, so that a company with many does not hold up the others. */
const PER_TURN = 20;
/** Calls to the model, retries counted: for one lead in a day, and for a company in a day. */
const LEAD_A_DAY = 6;
const companyADay = (monthly: number) => Math.max(40, Math.ceil(monthly / 10));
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
    private readonly models: CrmModelService,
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
    const [month, day, ofLead] = [await since(allowanceMonthStart(now)), await since(allowanceDayStart(now)), await since(allowanceDayStart(now), { leadId: id, kind: 'JUDGE' })];
    const { monthlyRuns } = setup.ai;
    // The month is used up: the lead stays "not judged" rather than waiting in the queue for weeks.
    if (month >= monthlyRuns) return null;
    const left = Math.min(2, monthlyRuns - month, companyADay(monthlyRuns) - day, LEAD_A_DAY - ofLead);
    if (left <= 0) return new Date(now.getTime() + 24 * 60 * MINUTE);

    const notNow = new Date(now.getTime() + NOT_NOW_MS);
    const model = await this.models.ready(companyId);
    if (!model) return notNow;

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
    const { answer, away } = await this.models.ask({ companyId, shopId: lead.shopId, leadId: id, kind: 'JUDGE', model, ...prompt, maxTokens: 500, attempts: left, parse: parseJudgement });
    if (away) return notNow;
    // Never in the asked shape: it stays "not judged" until something new comes in.
    if (!answer) return null;
    const points = pointsOf(answer.signals, setup.scoring.points);
    const marks = marksOf(answer, lead.contact.organisation?.gstin ?? null, setup.ai.marks);
    await this.keep(companyId, id, { points, temperature: temperatureOf(points, setup.scoring), marks }, answer, model);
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
}
