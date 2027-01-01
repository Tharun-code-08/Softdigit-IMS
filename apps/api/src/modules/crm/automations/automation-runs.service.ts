import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CrmStatusKind, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { visibleLeads } from '../access/crm-access';
import type { Hidden } from '../access/hidden-fields';
import { LeadsService } from '../leads/leads.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { CrmSetupService } from '../setup/crm-setup.service';
import { lockLead } from '../leads/lead-store';
import { assertFeature } from '../setup/crm-features';
import { automationSchema, isSeries } from './automation.schema';
import { after, holds, shownNote } from './automation-steps';
import { BY_HAND } from './series';
import { AutomationRunner, factsOf, LEAD_FOR_RUN } from './automation-runner.service';

const WITH_STEPS = { steps: { orderBy: { seq: 'asc' } }, lead: { select: { contact: { select: { name: true } } } } } satisfies Prisma.CrmAutomationRunInclude;
type Run = Prisma.CrmAutomationRunGetPayload<{ include: typeof WITH_STEPS }>;

/** What an automation did, and the two things a person can do about a run: stop it, or let it go on after a failure. */
@Injectable()
export class AutomationRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly runner: AutomationRunner,
    private readonly setups: CrmSetupService,
  ) {}

  /** The runs of one lead, for whoever may see the lead. */
  async ofLead(user: RequestUser, leadId: string) {
    const { setup, row, hidden } = await this.leads.visible(user, leadId);
    const runs = await this.prisma.crmAutomationRun.findMany({ where: { companyId: row.companyId, leadId: row.id }, include: WITH_STEPS, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50 });
    return runs.map((run) => asJson(run, setup, hidden));
  }

  /** Staff put one lead into a series (#1175). It starts at once, and a lead is in each series only once at a time. */
  async putIn(user: RequestUser, leadId: string, key: string) {
    const { setup, row, hidden } = await this.leads.visible(user, leadId);
    assertFeature(setup, 'series');
    const { companyId } = row;
    const { version } = await this.setups.live(companyId);
    const series = setup.automations.find((one) => one.key === key && one.active && isSeries(one));
    if (!series) throw new NotFoundException('Series not found');
    const runId = await this.prisma.$transaction(async (tx) => {
      await lockLead(tx, row.id);
      const lead = await tx.crmLead.findUniqueOrThrow({ where: { id: row.id }, include: LEAD_FOR_RUN });
      if (lead.deletedAt || lead.statusKind === CrmStatusKind.CLOSED || lead.statusKind === CrmStatusKind.CONVERTED) throw new ConflictException({ code: 'LEAD_OVER', message: 'This lead is not open any more' });
      if (!series.when.every((one) => holds(one, factsOf(lead, false)))) throw new BadRequestException('This series is not meant for a lead like this one');
      if ((await tx.crmAutomationRun.count({ where: { leadId: row.id, automationKey: key, state: { in: ['RUNNING', 'WAITING', 'APPROVAL'] } } })) > 0) throw new ConflictException({ code: 'IN_SERIES', message: 'This lead is in the series already' });
      return (await tx.crmAutomationRun.create({ data: { companyId, automationKey: key, setupVersion: version, recordType: 'lead', recordId: row.id, leadId: row.id, sourceKey: `${BY_HAND}${randomUUID()}` }, select: { id: true } })).id;
    });
    await this.runner.advance(runId);
    return this.one(runId, { setup, hidden });
  }

  choices(user: RequestUser) {
    return this.setups.automationChoices(requireCompanyId(user));
  }

  /** A test run on a lead this person may see, with the live setup. Nothing is written or sent. */
  async test(user: RequestUser, leadId: string, input: unknown) {
    const { setup, row } = await this.leads.visible(user, leadId);
    const parsed = automationSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0].message);
    const lead = await this.prisma.crmLead.findUniqueOrThrow({ where: { id: row.id }, include: LEAD_FOR_RUN });
    return this.setups.previewAutomation(row.companyId, setup, parsed.data, factsOf(lead, false));
  }

  /** The latest runs of the leads this person may see. */
  async list(user: RequestUser, state?: string) {
    const { scope, setup, hidden } = await this.leads.open(user);
    const runs = await this.prisma.crmAutomationRun.findMany({ where: { companyId: scope.companyId, lead: visibleLeads(scope), ...(state ? { state } : {}) }, include: WITH_STEPS, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 });
    return runs.map((run) => asJson(run, setup, hidden));
  }

  async stop(user: RequestUser, id: string) {
    const seen = await this.change(user, id, async (tx, run) => {
      if (run.state === 'DONE' || run.state === 'STOPPED') throw new ConflictException('This run has ended already');
      await this.runner.stop(tx, run, `Stopped by ${await this.nameOf(tx, user.id)}`);
    });
    return this.one(id, seen);
  }

  /** After a failure: try the step again, or, when the person saw that it had gone, go on behind it. */
  async retry(user: RequestUser, id: string, sent: boolean) {
    const seen = await this.change(user, id, async (tx, run) => {
      if (run.state !== 'FAILED') throw new ConflictException('Only a failed run can be tried again');
      const last = await tx.crmAutomationStep.findFirst({ where: { runId: run.id, state: { in: ['FAILED', 'UNSURE'] } }, orderBy: { seq: 'desc' } });
      if (sent) {
        if (last?.state !== 'UNSURE') throw new ConflictException('This step did not go');
        await tx.crmAutomationStep.update({ where: { id: last.id }, data: { state: 'DONE', error: null, note: `Marked as sent by ${await this.nameOf(tx, user.id)}` } });
      }
      await tx.crmAutomationRun.update({ where: { id: run.id }, data: { state: 'RUNNING', reason: null, attempts: 0, resumeAt: null, waitingFor: null, ...(sent ? { at: after(run.at) } : {}) } });
    });
    await this.runner.advance(id);
    return this.one(id, seen);
  }

  private async change(user: RequestUser, id: string, act: (tx: Prisma.TransactionClient, run: Prisma.CrmAutomationRunGetPayload<object>) => Promise<void>) {
    const { scope, setup, hidden } = await this.leads.open(user);
    const found = await this.prisma.crmAutomationRun.findFirst({ where: { id, companyId: scope.companyId, lead: visibleLeads(scope) }, select: { id: true } });
    if (!found) throw new NotFoundException('Run not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM crm_automation_runs WHERE id = ${id}::uuid FOR UPDATE`;
      await act(tx, await tx.crmAutomationRun.findUniqueOrThrow({ where: { id } }));
    });
    return { setup, hidden };
  }

  private async one(id: string, { setup, hidden }: { setup: CrmSetup; hidden: Hidden }) {
    return asJson(await this.prisma.crmAutomationRun.findUniqueOrThrow({ where: { id }, include: WITH_STEPS }), setup, hidden);
  }

  private async nameOf(tx: Prisma.TransactionClient, userId: string): Promise<string> {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
    return user?.name ?? user?.email ?? 'somebody';
  }
}

function asJson(run: Run, setup: CrmSetup, hidden: Hidden) {
  return {
    id: run.id,
    automationKey: run.automationKey,
    name: setup.automations.find((one) => one.key === run.automationKey)?.name ?? run.automationKey,
    state: run.state,
    reason: run.reason,
    leadId: run.leadId,
    leadName: run.lead.contact.name,
    createdAt: run.createdAt,
    resumeAt: run.state === 'WAITING' ? run.resumeAt : null,
    waitingFor: run.waitingFor,
    steps: run.steps.map((step) => ({ what: step.what, state: step.state, note: shownNote(step, hidden), error: step.error, at: step.createdAt })),
  };
}
