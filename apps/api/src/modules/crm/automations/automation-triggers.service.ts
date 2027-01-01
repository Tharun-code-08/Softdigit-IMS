import { Injectable, Logger } from '@nestjs/common';
import { CrmStageKind, CrmStatusKind, Prisma } from '@prisma/client';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { calendarDateIn, startOfDayIn, toDateOnly } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { CrmSetupService } from '../setup/crm-setup.service';
import type { Automation, TriggerType } from './automation.schema';
import { holds } from './automation-steps';
import { AutomationRunner, LEAD_FOR_RUN, factsOf } from './automation-runner.service';
import { wakeSeries } from './series';

type Tx = Prisma.TransactionClient;
/** Something that happened, as far as starting automations goes. */
type News = { is: { type: TriggerType; to?: string }[]; sourceKey: string; leadId: string; dealId?: string; at: Date; runId?: string | null };

const BATCH = 200;
const MOST_CHAIN = 3;
const RUNS_PER_LEAD_A_DAY = 20;
const RUNS_PER_COMPANY_A_DAY = 500;
/** A follow-up later than this starts nothing any more. */
const TOO_LATE = 24 * 3_600_000;
const QUOTATION_NEWS: Readonly<Record<string, TriggerType>> = { SENT: 'quotation_sent', ACCEPTED: 'quotation_accepted', EXPIRED: 'quotation_expired', CONVERTED: 'order_created' };

/** Where history is written, and what tells one of its rows apart. */
const TABLES = ['crm_lead_events', 'crm_deal_events', 'crm_activities', 'crm_messages', 'crm_submissions'] as const;
type Table = (typeof TABLES)[number];

/**
 * Turns what happened into runs. Each piece of history is looked at once: its row is marked in the transaction that
 * makes the runs, and a run is one per automation and source.
 */
@Injectable()
export class AutomationTriggers {
  private readonly logger = new Logger(AutomationTriggers.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly modules: ModuleAccessService,
    private readonly runner: AutomationRunner,
  ) {}

  /** Every company with something to look at or to carry on. */
  async sweep(now = new Date()): Promise<void> {
    const companies = await TenantContext.runWithSystemAccess(() => this.prisma.$queryRaw<{ id: string }[]>`
      SELECT company_id AS id FROM crm_lead_events WHERE auto_seen_at IS NULL
      UNION SELECT company_id FROM crm_deal_events WHERE auto_seen_at IS NULL
      UNION SELECT company_id FROM crm_activities WHERE auto_seen_at IS NULL
      UNION SELECT company_id FROM crm_messages WHERE auto_seen_at IS NULL
      UNION SELECT company_id FROM crm_submissions WHERE auto_seen_at IS NULL AND lead_id IS NOT NULL
      UNION SELECT company_id FROM crm_automation_runs WHERE state IN ('RUNNING', 'WAITING') AND (resume_at IS NULL OR resume_at <= ${now})
      UNION SELECT company_id FROM crm_setup_versions WHERE state = 'PUBLISHED' AND document->'features'->>'automations' = 'true'`);
    for (const { id } of companies) await this.company(id, now);
  }

  async company(companyId: string, now = new Date()): Promise<void> {
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      try {
        const { document: setup } = await this.setups.live(companyId);
        const on = setup.features.automations && (await this.modules.isEnabled(companyId, null, 'crm')) ? setup.automations.filter((one) => one.active && one.activeSince) : [];
        const version = (await this.setups.live(companyId)).version;
        for (const table of TABLES) await this.history(companyId, table, on, version);
        if (on.length > 0) {
          await this.late(companyId, on, version, now);
          await this.dates(companyId, on, version, now);
        }
        await this.runner.due(companyId, now);
      } catch (error) {
        this.logger.error(`Automations of company ${companyId} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  /** Marks what is new and starts what it calls for. Without automations it is only marked, so no backlog waits. */
  private async history(companyId: string, table: Table, on: Automation[], version: number): Promise<void> {
    const where = Prisma.sql`company_id = ${companyId}::uuid AND auto_seen_at IS NULL ${table === 'crm_submissions' ? Prisma.sql`AND lead_id IS NOT NULL` : Prisma.empty}`;
    const name = Prisma.raw(table);
    if (on.length === 0) {
      // A reply still wakes a run that waits for it.
      if (table !== 'crm_messages') {
        await this.prisma.$executeRaw`UPDATE ${name} SET auto_seen_at = now() WHERE ${where}`;
        return;
      }
    }
    for (let round = 0; round < 10; round++) {
      const rows = await this.prisma.$queryRaw<{ id: string }[]>`SELECT id FROM ${name} WHERE ${where} ORDER BY created_at LIMIT ${BATCH}`;
      for (const { id } of rows) {
        try {
          await this.prisma.$transaction(async (tx) => {
            const mine = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM ${name} WHERE id = ${id}::uuid AND auto_seen_at IS NULL FOR UPDATE SKIP LOCKED`;
            if (mine.length === 0) return;
            const news = await this.read(tx, table, id);
            if (news) for (const automation of on) await this.start(tx, companyId, automation, version, news);
            await tx.$executeRaw`UPDATE ${name} SET auto_seen_at = now() WHERE id = ${id}::uuid`;
          });
        } catch (error) {
          this.logger.warn(`Automations could not read ${table} ${id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (rows.length < BATCH) return;
    }
  }

  private async read(tx: Tx, table: Table, id: string): Promise<News | null> {
    if (table === 'crm_lead_events') {
      const event = await tx.crmLeadEvent.findUniqueOrThrow({ where: { id } });
      const is: News['is'] = [];
      if (event.type === 'CREATED') is.push({ type: 'lead_created' });
      if (event.type === 'OWNER' && (event.data as { to?: string | null }).to) is.push({ type: 'lead_assigned' });
      if (event.type === 'STATUS') is.push({ type: 'status_changed', to: event.toStatusKey ?? undefined });
      // Only of a quotation with no deal: one of a deal is told on the deal.
      const told = event.type === 'QUOTATION' ? QUOTATION_NEWS[String((event.data as { state?: string }).state)] : undefined;
      if (told) is.push({ type: told });
      return is.length ? { is, sourceKey: `event:${id}`, leadId: event.leadId, at: event.createdAt, runId: event.runId } : null;
    }
    if (table === 'crm_deal_events') {
      const event = await tx.crmDealEvent.findUniqueOrThrow({ where: { id }, include: { deal: { select: { leadId: true, deletedAt: true } } } });
      if (!event.deal.leadId || event.deal.deletedAt) return null;
      const is: News['is'] = [];
      if (event.type === 'STAGE') is.push({ type: 'deal_stage', to: event.stageKey });
      const quotation = event.type === 'QUOTATION' ? QUOTATION_NEWS[String((event.data as { state?: string }).state)] : undefined;
      if (quotation) is.push({ type: quotation });
      return is.length ? { is, sourceKey: `deal:${id}`, leadId: event.deal.leadId, dealId: event.dealId, at: event.createdAt, runId: event.runId } : null;
    }
    if (table === 'crm_activities') {
      const call = await tx.crmActivity.findUniqueOrThrow({ where: { id } });
      return call.type === 'CALL' && call.outcome === 'NO_ANSWER' ? { is: [{ type: 'no_answer' }], sourceKey: `call:${id}`, leadId: call.leadId, at: call.createdAt, runId: call.runId } : null;
    }
    if (table === 'crm_messages') {
      const message = await tx.crmMessage.findUniqueOrThrow({ where: { id }, include: { period: { select: { leadId: true } }, conversation: { select: { personId: true } } } });
      if (message.direction === 'IN') await wakeSeries(tx, message.companyId, message.conversation.personId);
      const leadId = message.period.leadId;
      if (message.direction !== 'IN' || !leadId) return null;
      // Only an answer: one that came before the question does not end the wait.
      await tx.crmAutomationRun.updateMany({ where: { leadId, state: 'WAITING', waitingFor: 'reply', waitingSince: { lt: message.createdAt } }, data: { resumeAt: message.createdAt } });
      return { is: [{ type: 'message_received' }], sourceKey: `message:${id}`, leadId, at: message.createdAt };
    }
    const form = await tx.crmSubmission.findUniqueOrThrow({ where: { id } });
    return form.leadId && !form.isTest ? { is: [{ type: 'form_sent' }], sourceKey: `form:${id}`, leadId: form.leadId, at: form.processedAt ?? form.createdAt } : null;
  }

  private async start(tx: Tx, companyId: string, automation: Automation, version: number, news: News): Promise<void> {
    const { type, to } = automation.trigger;
    if (!news.is.some((one) => one.type === type && (!to || one.to === to))) return;
    // Nothing from before it was switched on.
    if (news.at < new Date(automation.activeSince!)) return;
    const lead = await tx.crmLead.findFirst({ where: { id: news.leadId, companyId, deletedAt: null }, include: LEAD_FOR_RUN });
    if (!lead) return;
    // A closed lead is left alone, except by what waits for exactly that status.
    if (lead.statusKind === CrmStatusKind.CLOSED && !(type === 'status_changed' && news.is.some((one) => one.to === lead.statusKey))) return;
    if (!automation.when.every((one) => holds(one, factsOf(lead, false)))) return;
    const origin = news.runId ? await tx.crmAutomationRun.findUnique({ where: { id: news.runId }, select: { chain: true, automationKey: true } }) : null;
    const chain = origin ? [...origin.chain, origin.automationKey] : [];
    const refused = await this.refusal(tx, companyId, automation.key, chain, lead.id);
    await tx.crmAutomationRun.createMany({
      data: [{ companyId, automationKey: automation.key, setupVersion: version, recordType: news.dealId ? 'deal' : 'lead', recordId: news.dealId ?? lead.id, leadId: lead.id, dealId: news.dealId ?? null, sourceKey: news.sourceKey, chain, state: refused ? 'STOPPED' : 'RUNNING', reason: refused }],
      skipDuplicates: true,
    });
  }

  /** Why this one may not start, or null. A refused run is kept, so the history says why nothing happened. */
  private async refusal(tx: Tx, companyId: string, key: string, chain: string[], leadId: string): Promise<string | null> {
    if (chain.includes(key)) return 'It would have started itself again';
    if (chain.length >= MOST_CHAIN) return 'Too many automations started each other';
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const today = toDateOnly(calendarDateIn(new Date(), timeZone)).toISOString().slice(0, 10);
    const ran = { companyId, createdAt: { gte: startOfDayIn(today, timeZone) }, NOT: { state: 'STOPPED', seq: 0 } };
    if ((await tx.crmAutomationRun.count({ where: { ...ran, leadId } })) >= RUNS_PER_LEAD_A_DAY) return `This lead had ${RUNS_PER_LEAD_A_DAY} runs today`;
    if ((await tx.crmAutomationRun.count({ where: ran })) >= RUNS_PER_COMPANY_A_DAY) return `The company had ${RUNS_PER_COMPANY_A_DAY} runs today`;
    return null;
  }

  /** Follow-ups that are due and not done. Once for each time it was planned for. */
  private async late(companyId: string, on: Automation[], version: number, now: Date): Promise<void> {
    for (const automation of on.filter((one) => one.trigger.type === 'follow_up_late')) {
      const since = new Date(Math.max(new Date(automation.activeSince!).getTime(), now.getTime() - TOO_LATE));
      const rows = await this.prisma.crmActivity.findMany({ where: { companyId, type: 'FOLLOW_UP', doneAt: null, dueAt: { gte: since, lte: now }, lead: { deletedAt: null } }, take: 500, orderBy: { dueAt: 'asc' } });
      for (const row of rows) {
        await this.prisma.$transaction((tx) => this.start(tx, companyId, automation, version, { is: [{ type: 'follow_up_late' }], sourceKey: `late:${row.id}:${row.dueAt!.getTime()}`, leadId: row.leadId, at: now, runId: row.runId }));
      }
    }
  }

  private async dates(companyId: string, on: Automation[], version: number, now: Date): Promise<void> {
    const reached = on.filter((one) => one.trigger.type === 'date_reached');
    if (reached.length === 0) return;
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const today = toDateOnly(calendarDateIn(now, timeZone));
    const day = today.toISOString().slice(0, 10);
    for (const automation of reached) {
      const rows = automation.trigger.to === 'expected_on'
        ? (await this.prisma.crmDeal.findMany({ where: { companyId, deletedAt: null, stageKind: CrmStageKind.OPEN, expectedOn: today, leadId: { not: null } }, take: 500, select: { id: true, leadId: true } })).map((one) => ({ leadId: one.leadId!, dealId: one.id as string | undefined }))
        : (await this.prisma.crmLead.findMany({ where: { companyId, deletedAt: null, neededBy: today, statusKind: { in: [CrmStatusKind.NEW, CrmStatusKind.WORKING, CrmStatusKind.QUALIFIED] } }, take: 500, select: { id: true } })).map((one) => ({ leadId: one.id, dealId: undefined }));
      for (const { leadId, dealId } of rows) {
        await this.prisma.$transaction((tx) => this.start(tx, companyId, automation, version, { is: [{ type: 'date_reached', to: automation.trigger.to }], sourceKey: `date:${automation.trigger.to}:${dealId ?? leadId}:${day}`, leadId, dealId, at: now }));
      }
    }
  }
}
