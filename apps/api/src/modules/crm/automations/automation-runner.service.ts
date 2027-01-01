import { BadRequestException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ApprovalStatus, ApprovalType, CrmMessageDirection, CrmSetupState, CrmStatusKind, type CrmAutomationRun, type Prisma } from '@prisma/client';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { ActionRegistry } from '../../../common/workflow-engine/plugins/action-registry';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { type ApprovalDecisionContext, type ApprovalDecisionHandler, ApprovalHandlerRegistry } from '../../approvals/services/approval-handler.registry';
import { ApprovalService } from '../../approvals/services/approval.service';
import { ChatDeskService } from '../inbox/chat-desk.service';
import { Assigner, assignees } from '../leads/lead-assignment';
import { addEvent, lockLead, refreshFollowUp, setStatus } from '../leads/lead-store';
import { momentText } from '../meetings/meeting-store';
import { LeadsService } from '../leads/leads.service';
import { scoreOf } from '../leads/temperature';
import { storedSetup, type CrmSetup } from '../setup/crm-setup.schema';
import { CrmSetupService } from '../setup/crm-setup.service';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { AutoMailService } from '../email/auto-mail.service';
import { isSeries, type ActionStep, type Automation, type Step } from './automation.schema';
import { automationOrigin } from './automation-origin';
import { after, type Facts, holds, inWords, settle, stepAt } from './automation-steps';
import { isByHand, seriesOver } from './series';
import { nextWorkingMoment } from './working-hours';

type Tx = Prisma.TransactionClient;
type Outcome = { state: 'DONE' | 'SKIPPED'; note: string };
/** A step that reaches outside: written down before it is tried, so it is never tried twice by itself. */
type External = { stepId: string; run: CrmAutomationRun; automation: Automation; step: ActionStep; setup: CrmSetup };

/** How long a send may take before another worker calls it lost. Longer than any call's own time limit. */
const LEASE = 5 * 60_000;
const TRIES = 3;
const RETRY_AFTER = 5 * 60_000;
const MOST_MESSAGES_A_DAY = 3;
/** Steps that write to the person. */
const WRITES = ['message', 'email'];
export const LEAD_DELETED = 'The lead was deleted';
const ENOUGH = { state: 'SKIPPED' as const, note: `This lead had ${MOST_MESSAGES_A_DAY} automatic messages in the last day` };

export const LEAD_FOR_RUN = { contact: true } satisfies Prisma.CrmLeadInclude;
export type RunLead = Prisma.CrmLeadGetPayload<{ include: typeof LEAD_FOR_RUN }>;

export const factsOf = (lead: RunLead, replied: boolean): Facts => ({
  source: lead.sourceKey,
  status: lead.statusKey,
  temperature: lead.temperature ?? '',
  city: lead.contact.city ?? '',
  product_group: lead.productGroup ?? '',
  budget: lead.budget?.toNumber() ?? null,
  owner: lead.ownerId ?? '',
  label: lead.labels,
  replied,
});

/** Whether they wrote to us since this moment. */
export async function repliedSince(db: Tx | PrismaService, leadId: string, since: Date): Promise<boolean> {
  return (await db.crmMessage.count({ where: { direction: CrmMessageDirection.IN, createdAt: { gt: since }, period: { leadId } } })) > 0;
}

/**
 * Carries out runs, one step in one transaction. A step that only writes to the database happens together with its
 * history line or not at all. A step that reaches outside is written down first: found unfinished after a restart,
 * it is shown to a person and never repeated by itself.
 */
@Injectable()
export class AutomationRunner implements ApprovalDecisionHandler, OnModuleInit {
  readonly approvalType = ApprovalType.CRM_AUTOMATION;
  private readonly logger = new Logger(AutomationRunner.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly leads: LeadsService,
    private readonly chats: ChatDeskService,
    private readonly actions: ActionRegistry,
    private readonly outbox: OutboxService,
    private readonly approvals: ApprovalService,
    private readonly handlers: ApprovalHandlerRegistry,
    private readonly modules: ModuleAccessService,
    private readonly mails: AutoMailService,
    private readonly permissions: ContactPermissionService,
  ) {}

  onModuleInit(): void {
    this.handlers.register(this);
  }

  /** Every run of one company that has something to do now. */
  async due(companyId: string, now = new Date()): Promise<void> {
    const rows = await this.prisma.crmAutomationRun.findMany({
      where: { companyId, state: { in: ['RUNNING', 'WAITING'] }, OR: [{ resumeAt: null }, { resumeAt: { lte: now } }] },
      orderBy: [{ resumeAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      take: 500,
      select: { id: true },
    });
    for (const { id } of rows) await this.advance(id, now);
  }

  /** Takes one run as far as it can go now. */
  async advance(runId: string, now = new Date()): Promise<void> {
    try {
      for (let turns = 0; turns < 100; turns++) {
        const next = await this.prisma.$transaction((tx) => this.one(tx, runId, now), { timeout: 30_000 });
        if (next === 'STOP') return;
        if (next !== 'AGAIN') await this.outside(next, now);
      }
    } catch (error) {
      this.logger.warn(`Automation run ${runId} failed a step: ${error instanceof Error ? error.message : String(error)}`);
      await this.failed(runId, error, now);
    }
  }

  private async one(tx: Tx, runId: string, now: Date): Promise<'AGAIN' | 'STOP' | External> {
    // Another worker has it.
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM crm_automation_runs WHERE id = ${runId}::uuid FOR UPDATE SKIP LOCKED`;
    if (locked.length === 0) return 'STOP';
    const run = await tx.crmAutomationRun.findUniqueOrThrow({ where: { id: runId } });
    if ((run.state !== 'RUNNING' && run.state !== 'WAITING') || (run.resumeAt && run.resumeAt > now)) return 'STOP';

    const unfinished = await tx.crmAutomationStep.findFirst({ where: { runId, state: 'CLAIMED' } });
    if (unfinished) {
      const error = 'The program stopped while this was being sent: it may or may not have gone';
      await tx.crmAutomationStep.update({ where: { id: unfinished.id }, data: { state: 'UNSURE', error, finishedAt: now } });
      await this.end(tx, run, 'FAILED', error);
      return 'STOP';
    }

    if (!(await this.modules.isEnabled(run.companyId, null, 'crm'))) return this.end(tx, run, 'STOPPED', 'The CRM is switched off');
    const live = await this.setups.live(run.companyId, tx);
    if (!live.document.features.automations) return this.end(tx, run, 'STOPPED', 'Automations are switched off');
    if (!live.document.automations.some((one) => one.key === run.automationKey && one.active)) return this.end(tx, run, 'STOPPED', 'This automation is switched off');
    const { setup, automation } = await this.pinned(tx, run, live);
    if (!automation) return this.end(tx, run, 'STOPPED', 'This automation is gone');
    // Staff who change the lead at this moment go first or wait.
    await lockLead(tx, run.leadId);
    const lead = await tx.crmLead.findUniqueOrThrow({ where: { id: run.leadId }, include: LEAD_FOR_RUN });
    if (lead.deletedAt) return this.end(tx, run, 'STOPPED', LEAD_DELETED);
    if (lead.statusKind === CrmStatusKind.CLOSED && lead.statusAt > run.createdAt) return this.end(tx, run, 'STOPPED', 'The lead was closed');

    if (isSeries(automation)) {
      const over = live.document.features.series ? await seriesOver(tx, run, lead) : ({ state: 'STOPPED', reason: 'Series are switched off' } as const);
      if (over) return this.end(tx, run, over.state, over.reason);
    }

    const at = settle(automation.steps, run.at);
    if (at === null) return this.end(tx, run, 'DONE', null);
    const step = stepAt(automation.steps, at)!;
    const here = { ...run, at };

    if (step.kind === 'stop') {
      await this.write(tx, here, 'stop', 'DONE', 'Stops here');
      return this.end(tx, { ...here, seq: here.seq + 1 }, 'DONE', null);
    }
    if (step.kind === 'if') {
      const replied = await repliedSince(tx, run.leadId, run.waitingSince ?? run.createdAt);
      const yes = step.all.every((one) => holds(one, factsOf(lead, replied)));
      const owners = step.all.filter((one) => one.field === 'owner' && one.value).map((one) => one.value);
      const people = owners.length ? await tx.user.findMany({ where: { id: { in: owners } }, select: { id: true, name: true } }) : [];
      const person = (id: string) => people.find((one) => one.id === id)?.name ?? 'somebody who left';
      await this.write(tx, here, 'if', 'DONE', `${yes ? 'Yes' : 'No'}: ${step.all.map((one) => inWords(one, setup, person)).join(' and ')}`);
      await tx.crmAutomationRun.update({ where: { id: run.id }, data: { at: `${at}.${yes ? 'then' : 'otherwise'}.0`, seq: { increment: 1 }, state: 'RUNNING' } });
      return 'AGAIN';
    }
    if (step.kind === 'wait' || step.kind === 'wait_reply') return this.wait(tx, here, step, setup, live.document, now);

    if (step.action === 'approval') {
      await this.askApproval(tx, here, lead, step, automation);
      return 'STOP';
    }
    if (step.action === 'message' || step.action === 'email' || step.action === 'webhook') {
      const claimed = await this.write(tx, here, step.action, 'CLAIMED', null);
      await tx.crmAutomationRun.update({ where: { id: run.id }, data: { at, seq: { increment: 1 }, state: 'RUNNING', waitingFor: null, resumeAt: new Date(now.getTime() + LEASE) } });
      return { stepId: claimed.id, run: { ...here, seq: here.seq + 1 }, automation, step, setup: live.document };
    }
    const outcome = await automationOrigin.run(run.id, () => this.act(tx, live.document, lead, step, automation, run.id, now));
    await this.write(tx, here, step.action, outcome.state, outcome.note);
    await this.move(tx, here);
    return 'AGAIN';
  }

  private async wait(tx: Tx, run: CrmAutomationRun, step: Extract<Step, { kind: 'wait' | 'wait_reply' }>, pinned: CrmSetup, live: CrmSetup, now: Date): Promise<'AGAIN' | 'STOP'> {
    const forReply = step.kind === 'wait_reply';
    const stops = step.kind === 'wait_reply' && step.stopIfAnswered === true;
    const waiting = run.waitingFor === (forReply ? 'reply' : 'time');
    if (waiting) {
      if (forReply) {
        const answered = await repliedSince(tx, run.leadId, run.waitingSince!);
        await this.write(tx, run, step.kind, 'DONE', answered ? (stops ? 'They answered: nothing more to do' : 'They answered') : 'No answer in time');
        if (answered && stops) return this.end(tx, { ...run, seq: run.seq + 1 }, 'DONE', null);
      }
      await this.move(tx, forReply ? { ...run, seq: run.seq } : { ...run, seq: run.seq - 1 });
      return 'AGAIN';
    }
    // An answer counts from the message it answers, also one that came before this wait began.
    const since = forReply ? ((await tx.crmAutomationStep.findFirst({ where: { runId: run.id, what: { in: WRITES }, state: 'DONE' }, orderBy: { seq: 'desc' }, select: { createdAt: true } }))?.createdAt ?? run.createdAt) : null;
    if (since && (await repliedSince(tx, run.leadId, since))) {
      await this.write(tx, run, step.kind, 'DONE', stops ? 'They had answered already: nothing more to do' : 'They had answered already');
      if (stops) return this.end(tx, { ...run, seq: run.seq + 1 }, 'DONE', null);
      await this.move(tx, run, { waitingSince: since });
      return 'AGAIN';
    }
    let until = new Date(now.getTime() + step.minutes * 60_000);
    const timeZone = await companyTimeZone(this.prisma, run.companyId);
    if (step.workingHours) {
      until = nextWorkingMoment(until, live.workingHours ?? pinned.workingHours, timeZone);
    }
    if (!forReply) await this.write(tx, run, step.kind, 'DONE', `Waits until ${momentText(until, timeZone)}`);
    await tx.crmAutomationRun.update({ where: { id: run.id }, data: { at: run.at, state: 'WAITING', waitingFor: forReply ? 'reply' : 'time', resumeAt: until, ...(since ? { waitingSince: since } : {}), ...(forReply ? {} : { seq: { increment: 1 } }) } });
    return 'STOP';
  }

  /** An action that only writes to the database. */
  private async act(tx: Tx, setup: CrmSetup, lead: RunLead, step: ActionStep, automation: Automation, runId: string, now: Date): Promise<Outcome> {
    const done = (note: string): Outcome => ({ state: 'DONE', note });
    const skipped = (note: string): Outcome => ({ state: 'SKIPPED', note });
    const rule = `Automation: ${automation.name}`;
    if (step.action === 'assign') {
      if (!lead.shopId) return skipped('The lead has no shop yet');
      const to = step.to === 'rule' ? (await new Assigner(this.prisma, lead.companyId, setup).ownerFor({ shopId: lead.shopId, city: lead.contact.city, productGroup: lead.productGroup, sourceKey: lead.sourceKey }))?.userId : step.to;
      if (!to) return skipped('No assignment rule fits this lead');
      if (to === lead.ownerId) return skipped('They have the lead already');
      if (!(await assignees(this.prisma, lead.companyId, lead.shopId)).some((one) => one.id === to)) return skipped('This person cannot work leads of this shop any more');
      await this.leads.giveIn(tx, setup, lead, to, null, rule);
      return done('Given');
    }
    if (step.action === 'status') {
      const status = setup.statuses.find((one) => one.key === step.statusKey && one.active);
      if (!status) return skipped('This status is switched off');
      if (lead.statusKind === CrmStatusKind.CONVERTED) return skipped('The lead is a customer already');
      if (lead.statusKey === status.key) return skipped('It has this status already');
      await setStatus(tx, setup, lead, status.key, { actorId: null, rule });
      return done(`Status: ${status.name}`);
    }
    if (step.action === 'task') {
      const dueAt = new Date(now.getTime() + step.inMinutes * 60_000);
      await tx.crmActivity.create({ data: { companyId: lead.companyId, leadId: lead.id, type: 'FOLLOW_UP', body: step.title, dueAt, runId } });
      await refreshFollowUp(tx, lead.id);
      return done(`Follow-up: ${step.title}`);
    }
    if (step.action === 'notify') {
      const userId = step.who === 'owner' ? lead.ownerId : step.who;
      if (!userId) return skipped('The lead has no owner to tell');
      const member = await tx.companyMembership.findFirst({ where: { companyId: lead.companyId, userId, status: 'ACTIVE' }, select: { user: { select: { name: true, email: true } } } });
      if (!member) return skipped('This person has left');
      await this.outbox.emit(tx, { eventType: 'crm.automation-notice', eventVersion: 1, aggregateType: 'crm_lead', aggregateId: lead.id, companyId: lead.companyId, payload: { userId, leadId: lead.id, leadName: lead.contact.name, text: step.text } });
      return done(`Told ${member.user.name ?? member.user.email}: ${step.text}`);
    }
    if (step.action === 'label') {
      if (lead.labels.includes(step.label)) return skipped('It has this label already');
      await tx.crmLead.update({ where: { id: lead.id }, data: { labels: { push: step.label } } });
      await addEvent(tx, lead, 'CHANGED', null, { rule, data: { fields: 'labels', label: step.label, undo: { label: step.label } } });
      return done(`Label: ${step.label}`);
    }
    if (step.action === 'points') {
      // Kept apart from the AI's own count, which the next judgement replaces.
      const addedPoints = Math.min(1000, Math.max(-1000, lead.addedPoints + step.points));
      const judged = await tx.crmLeadScore.findFirst({ where: { leadId: lead.id }, orderBy: { createdAt: 'desc' }, select: { points: true } });
      const score = scoreOf(judged?.points ?? null, addedPoints, setup.scoring);
      await tx.crmLead.update({ where: { id: lead.id }, data: { addedPoints, ...score } });
      await addEvent(tx, lead, 'CHANGED', null, { rule, data: { fields: 'points', points: addedPoints - lead.addedPoints, undo: { points: addedPoints - lead.addedPoints } } });
      return done(`Points: ${score.points ?? 0}`);
    }
    throw new BadRequestException(`Unknown action ${step.action}`);
  }

  private async askApproval(tx: Tx, run: CrmAutomationRun, lead: RunLead, step: Extract<ActionStep, { action: 'approval' }>, automation: Automation): Promise<void> {
    const approver = await tx.user.findFirst({ where: { id: step.approverId, isActive: true, deletedAt: null, memberships: { some: { companyId: run.companyId, status: 'ACTIVE' } } }, select: { id: true, name: true, email: true } });
    if (!approver) {
      await this.write(tx, run, 'approval', 'FAILED', null, 'The person who approves has left');
      await this.end(tx, { ...run, seq: run.seq + 1 }, 'FAILED', 'The person who approves has left');
      return;
    }
    const request = await tx.approvalRequest.create({
      data: { companyId: run.companyId, requestedBy: approver.id, assignedTo: approver.id, approvalType: ApprovalType.CRM_AUTOMATION, referenceId: run.leadId, documentNumber: lead.contact.name.slice(0, 60), description: `${automation.name}: ${step.text}`, status: ApprovalStatus.PENDING },
    });
    await this.approvals.notifyRequested(tx, request);
    await this.write(tx, run, 'approval', 'DONE', `Asked ${approver.name ?? approver.email}: ${step.text}`);
    await tx.crmAutomationRun.update({ where: { id: run.id }, data: { at: run.at, state: 'APPROVAL', approvalId: request.id, waitingFor: null, resumeAt: null, seq: { increment: 1 } } });
  }

  async onApproved(tx: Tx, ctx: ApprovalDecisionContext): Promise<void> {
    const run = await tx.crmAutomationRun.findFirst({ where: { approvalId: ctx.request.id, state: 'APPROVAL' } });
    if (!run) return;
    await tx.crmAutomationRun.update({ where: { id: run.id }, data: { at: after(run.at), state: 'RUNNING', approvalId: null, attempts: 0 } });
  }

  async onRejected(tx: Tx, ctx: ApprovalDecisionContext & { reason: string }): Promise<void> {
    const run = await tx.crmAutomationRun.findFirst({ where: { approvalId: ctx.request.id, state: 'APPROVAL' } });
    if (run) await this.end(tx, run, 'STOPPED', `Refused: ${ctx.reason}`);
  }

  /** The message or the call, outside any transaction. */
  private async outside({ stepId, run, automation, step, setup }: External, now: Date): Promise<void> {
    let result: { state: 'DONE' | 'SKIPPED' | 'FAILED' | 'UNSURE'; note: string; retry?: boolean };
    try {
      const greeting = automation.trigger.type === 'lead_created' || automation.trigger.type === 'form_sent';
      result = step.action === 'message' ? await this.message(run, step, setup, stepId, greeting, now) : step.action === 'email' ? await this.email(run, automation, step, setup, stepId, now) : await this.webhook(run, automation, step as Extract<ActionStep, { action: 'webhook' }>);
    } catch (error) {
      this.logger.warn(`Step ${stepId} of run ${run.id}: ${error instanceof Error ? error.message : String(error)}`);
      result = { state: 'UNSURE', note: 'No answer came back: it may or may not have gone' };
    }
    await this.prisma.$transaction(async (tx) => {
      // A person may have decided about this step meanwhile: theirs counts.
      const done = await tx.crmAutomationStep.updateMany({ where: { id: stepId, state: 'CLAIMED' }, data: { state: result.state, note: result.state === 'FAILED' || result.state === 'UNSURE' ? null : result.note, error: result.state === 'FAILED' || result.state === 'UNSURE' ? result.note : null, finishedAt: new Date() } });
      if (done.count === 0) return;
      await tx.$queryRaw`SELECT 1 FROM crm_automation_runs WHERE id = ${run.id}::uuid FOR UPDATE`;
      // Stopped while it was being sent: the line says what happened, and the run stays stopped.
      if ((await tx.crmAutomationRun.count({ where: { id: run.id, state: 'RUNNING' } })) === 0) return;
      if (result.state === 'DONE' || result.state === 'SKIPPED') return this.move(tx, { ...run, seq: run.seq - 1 });
      const attempts = run.attempts + 1;
      if (result.state === 'FAILED' && result.retry && attempts < TRIES) {
        await tx.crmAutomationRun.update({ where: { id: run.id }, data: { state: 'WAITING', waitingFor: 'retry', attempts, resumeAt: new Date(now.getTime() + attempts * RETRY_AFTER) } });
        return;
      }
      await this.end(tx, run, 'FAILED', result.note);
    });
  }

  private async message(run: CrmAutomationRun, step: ActionStep, setup: CrmSetup, stepId: string, greeting: boolean, now: Date) {
    const lead = await this.prisma.crmLead.findUniqueOrThrow({ where: { id: run.leadId }, include: LEAD_FOR_RUN });
    // Deleted after the step was claimed: it is not written to any more.
    if (lead.deletedAt) return { state: 'SKIPPED' as const, note: LEAD_DELETED };
    if (await this.hadEnough(run.leadId, now)) return ENOUGH;
    // Whoever said stop on WhatsApp, for whatever it was, gets nothing of a series there.
    if (isByHand(run) && (await this.permissions.saidStop(run.companyId, lead.personId, 'WHATSAPP'))) return { state: 'SKIPPED' as const, note: 'This person asked for no more messages' };
    const { templateId } = step as Extract<ActionStep, { action: 'message' }>;
    // A second message of this run, or one a person sends again, is no second greeting.
    const first = greeting && (await this.prisma.crmAutomationStep.count({ where: { runId: run.id, what: 'message', id: { not: stepId }, state: { not: 'SKIPPED' } } })) === 0;
    const sent = await automationOrigin.run(run.id, () => this.chats.sendForAutomation(setup, lead, templateId, `auto:${stepId}`, first, now));
    if (sent.status === 'SENT') return { state: 'DONE' as const, note: sent.note };
    if (sent.status === 'SKIPPED') return { state: 'SKIPPED' as const, note: sent.note };
    // A clear refusal is not repeated by itself: WhatsApp would refuse the same message again.
    return { state: sent.status === 'FAILED' ? ('FAILED' as const) : ('UNSURE' as const), note: sent.note };
  }

  private async hadEnough(leadId: string, now: Date): Promise<boolean> {
    return (await this.prisma.crmAutomationStep.count({ where: { what: { in: WRITES }, state: 'DONE', createdAt: { gte: new Date(now.getTime() - 86_400_000) }, run: { leadId } } })) >= MOST_MESSAGES_A_DAY;
  }

  private async email(run: CrmAutomationRun, automation: Automation, step: Extract<ActionStep, { action: 'email' }>, setup: CrmSetup, stepId: string, now: Date) {
    const lead = await this.prisma.crmLead.findUniqueOrThrow({ where: { id: run.leadId }, include: LEAD_FOR_RUN });
    if (lead.deletedAt) return { state: 'SKIPPED' as const, note: LEAD_DELETED };
    if (await this.hadEnough(run.leadId, now)) return ENOUGH;
    const { status, note, retry } = await automationOrigin.run(run.id, () => this.mails.send(setup, lead, step, `auto:${stepId}`, `Automation: ${automation.name}`, now));
    return { state: status === 'SENT' ? ('DONE' as const) : status === 'UNKNOWN' ? ('UNSURE' as const) : status, note, retry };
  }

  private async webhook(run: CrmAutomationRun, automation: Automation, step: Extract<ActionStep, { action: 'webhook' }>) {
    const lead = await this.prisma.crmLead.findUniqueOrThrow({ where: { id: run.leadId }, include: LEAD_FOR_RUN });
    if (lead.deletedAt) return { state: 'SKIPPED' as const, note: LEAD_DELETED };
    // Braces would be read as fields to fill in.
    const plain = (text: string | null) => (text ?? '').replace(/[{}]/g, '');
    const body = { event: 'crm.automation', automation: automation.key, lead: { id: lead.id, name: plain(lead.contact.name), phone: plain(lead.contact.phone), email: plain(lead.contact.email), status: lead.statusKey, source: lead.sourceKey } };
    const result = await this.actions.execute(
      { type: 'webhook', params: { connection: step.connection, ...(step.path ? { path: step.path } : {}), body } },
      { companyId: run.companyId, nodeKey: run.at, workflowKey: `crm:${automation.key}`, workflowVersion: run.setupVersion, correlationId: `${run.id}:${run.at}`, shopId: lead.shopId ?? undefined },
    );
    const note = result.detail.slice(0, 300);
    if (result.performed) return { state: 'DONE' as const, note };
    const status = Number(/^webhook: HTTP (\d+)/.exec(result.detail)?.[1] ?? 0);
    // Only these are sure not to have arrived: it was never sent, or the other side said "later".
    const unsent = status === 429 || /^webhook: (oauth|could not read)/.test(result.detail);
    if (result.retryable && !unsent) return { state: 'UNSURE' as const, note: `It may or may not have arrived (${note})` };
    return { state: 'FAILED' as const, note, retry: result.retryable === true };
  }

  /** A person stops a run. What is being sent at this moment still arrives. */
  async stop(tx: Tx, run: CrmAutomationRun, reason: string): Promise<void> {
    await this.end(tx, run, 'STOPPED', reason);
  }

  /** A step that threw: its transaction is gone, so the failure is written by itself. */
  private async failed(runId: string, error: unknown, now: Date): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const run = await tx.crmAutomationRun.findUnique({ where: { id: runId } });
      if (!run || (run.state !== 'RUNNING' && run.state !== 'WAITING')) return;
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
      const attempts = run.attempts + 1;
      await this.write(tx, run, 'step', 'FAILED', null, message);
      await tx.crmAutomationRun.update({
        where: { id: runId },
        data: attempts < TRIES ? { attempts, seq: { increment: 1 }, state: 'WAITING', waitingFor: 'retry', resumeAt: new Date(now.getTime() + attempts * RETRY_AFTER) } : { attempts, seq: { increment: 1 }, state: 'FAILED', reason: message, resumeAt: null },
      });
    });
  }

  /** The setup version the run started on. */
  private async pinned(tx: Tx, run: CrmAutomationRun, live: { version: number; document: CrmSetup }) {
    const row = run.setupVersion === live.version ? null : await tx.crmSetupVersion.findFirst({ where: { companyId: run.companyId, version: run.setupVersion, state: CrmSetupState.PUBLISHED } });
    const setup = row ? storedSetup(row.document) : live.document;
    return { setup, automation: setup.automations.find((one) => one.key === run.automationKey) ?? null };
  }

  private write(tx: Tx, run: CrmAutomationRun, what: string, state: string, note: string | null, error?: string) {
    return tx.crmAutomationStep.create({ data: { companyId: run.companyId, runId: run.id, seq: run.seq + 1, at: run.at, what, state, note, error: error ?? null, finishedAt: state === 'CLAIMED' ? null : new Date() } });
  }

  /** On to the next step. `run.seq` is the number of history lines before this step's own. */
  private async move(tx: Tx, run: CrmAutomationRun, more: { waitingSince?: Date } = {}): Promise<void> {
    await tx.crmAutomationRun.update({ where: { id: run.id }, data: { at: after(run.at), seq: run.seq + 1, attempts: 0, state: 'RUNNING', waitingFor: null, resumeAt: null, ...more } });
  }

  private async end(tx: Tx, run: CrmAutomationRun, state: 'DONE' | 'STOPPED' | 'FAILED', reason: string | null): Promise<'STOP'> {
    if (run.approvalId) await tx.approvalRequest.updateMany({ where: { id: run.approvalId, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.REJECTED, rejectedAt: new Date(), rejectionReason: reason ?? 'The run ended' } });
    await tx.crmAutomationRun.update({ where: { id: run.id }, data: { at: run.at, seq: run.seq, state, reason, resumeAt: null, waitingFor: null, approvalId: null } });
    return 'STOP';
  }
}
