import { BadRequestException, Injectable } from '@nestjs/common';
import { CrmStatusKind, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { leadNotFound, visibleLeads } from '../access/crm-access';
import { holdStep, rememberStep, stepSlot, wasTaken } from '../access/one-step';
import { applyFact, qualifyIfReady, refreshFollowUp } from '../leads/lead-store';
import { LEAD_ROW, LeadsService, leadJson } from '../leads/leads.service';
import type { ChangeFollowUpDto, PlanFollowUpDto, RecordCallDto, VerifyLeadDto, VerifyResult, WriteNoteDto } from './activities.dto';
import { spokenTo, type CallOutcome } from './call-outcomes';
import { TO_VERIFY } from '../leads/lead-verify';

/** A check by phone is a call like any other, with what the caller found. */
const VERIFY_CALL: Record<VerifyResult, CallOutcome> = { INTERESTED: 'INTERESTED', MISTAKE: 'NOT_INTERESTED', NO_ANSWER: 'NO_ANSWER', TRY_AGAIN: 'CALL_BACK' };
/** What an ordinary call to a doubtful lead says about the doubt. Other results leave it for a person to settle. */
const CALL_VERIFY: Partial<Record<CallOutcome, VerifyResult>> = { INTERESTED: 'INTERESTED', WANTS_PRICE: 'INTERESTED', CALL_BACK: 'TRY_AGAIN', NO_ANSWER: 'NO_ANSWER' };

/** A call can be told of a week later at most. */
const LATEST_MS = 7 * 86_400_000;
/** When the call was made: now, or the time the phone noted. Never later than now, whatever the clock of the phone says. */
function momentOf(madeAt: string | undefined, now = new Date()): Date {
  if (!madeAt) return now;
  return new Date(Math.min(now.getTime(), Math.max(new Date(madeAt).getTime(), now.getTime() - LATEST_MS)));
}

@Injectable()
export class ActivitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
  ) {}

  /** A call that was made: its result, what was said, and what comes next. A phone without a signal tells of it later. */
  async recordCall(user: RequestUser, leadId: string, dto: RecordCallDto, key?: string) {
    return this.called(user, leadId, dto, undefined, key);
  }

  /** A lead on Verify by call: the call is logged, and the list is told what came of it. */
  async verify(user: RequestUser, leadId: string, { result, note, followUpAt }: VerifyLeadDto) {
    return this.called(user, leadId, { outcome: VERIFY_CALL[result], note, followUpAt }, result);
  }

  private async called(user: RequestUser, leadId: string, dto: RecordCallDto, verified?: VerifyResult, key?: string) {
    const slot = stepSlot(user, key);
    if (await wasTaken(this.prisma, slot, leadId)) return this.leads.getIfStillSeen(user, leadId);
    const { scope, setup } = await this.leads.visible(user, leadId);
    await this.prisma.$transaction(async (tx) => {
      if (await holdStep(tx, slot, leadId)) return;
      await rememberStep(tx, slot, leadId);
      const lead = await this.leads.lockVisible(tx, scope, leadId);
      const made = momentOf(dto.madeAt);
      const doubtful = Boolean(lead.verify && TO_VERIFY.includes(lead.verify));
      if (verified && !doubtful) throw new BadRequestException('This lead is not waiting to be checked by a call');
      const found = verified ?? (doubtful ? CALL_VERIFY[dto.outcome] : undefined);
      // Spoken to and interested: the doubt is settled.
      if (found) await tx.crmLead.update({ where: { id: leadId }, data: { verify: found, ...(found === 'INTERESTED' ? { marks: [] } : {}) } });
      await tx.crmActivity.create({ data: { companyId: lead.companyId, leadId, type: 'CALL', outcome: dto.outcome, body: dto.note || null, doneAt: made, createdById: user.id } });
      // The follow-up that was due is this call.
      await tx.crmActivity.updateMany({ where: { leadId, type: 'FOLLOW_UP', doneAt: null, dueAt: { lte: made } }, data: { doneAt: made } });
      if (dto.followUpAt) await this.plan(tx, lead.companyId, leadId, user.id, dto.followUpAt);
      await refreshFollowUp(tx, leadId);
      // "A mistake" and "try again" from the call list move nothing: the person closes the lead, or calls later.
      if (verified === 'MISTAKE' || verified === 'TRY_AGAIN') return;
      const moved = await applyFact(tx, setup, lead, spokenTo(dto.outcome) ? 'answered' : 'tried', user.id);
      await qualifyIfReady(tx, setup, moved, user.id);
    });
    return this.leads.get(user, leadId);
  }

  async writeNote(user: RequestUser, leadId: string, { note }: WriteNoteDto, key?: string) {
    const slot = stepSlot(user, key);
    if (await wasTaken(this.prisma, slot, leadId)) return this.leads.getIfStillSeen(user, leadId);
    const { scope } = await this.leads.visible(user, leadId);
    await this.prisma.$transaction(async (tx) => {
      if (await holdStep(tx, slot, leadId)) return;
      await rememberStep(tx, slot, leadId);
      const lead = await this.leads.lockVisible(tx, scope, leadId);
      await tx.crmActivity.create({ data: { companyId: lead.companyId, leadId, type: 'NOTE', body: note, createdById: user.id } });
    });
    return this.leads.get(user, leadId);
  }

  async planFollowUp(user: RequestUser, leadId: string, { dueAt, note }: PlanFollowUpDto, key?: string) {
    const slot = stepSlot(user, key);
    if (await wasTaken(this.prisma, slot, leadId)) return this.leads.getIfStillSeen(user, leadId);
    const { scope } = await this.leads.visible(user, leadId);
    await this.prisma.$transaction(async (tx) => {
      if (await holdStep(tx, slot, leadId)) return;
      await rememberStep(tx, slot, leadId);
      const lead = await this.leads.lockVisible(tx, scope, leadId);
      if (lead.statusKind === CrmStatusKind.CLOSED) throw new BadRequestException('This lead is closed. Open it again first');
      await this.plan(tx, lead.companyId, leadId, user.id, dueAt, note);
      await refreshFollowUp(tx, leadId);
    });
    return this.leads.get(user, leadId);
  }

  private plan(tx: Prisma.TransactionClient, companyId: string, leadId: string, createdById: string, dueAt: string, body?: string) {
    return tx.crmActivity.create({ data: { companyId, leadId, type: 'FOLLOW_UP', dueAt: new Date(dueAt), body: body || null, createdById } });
  }

  /** Done, or moved to another time. */
  async changeFollowUp(user: RequestUser, id: string, dto: ChangeFollowUpDto, key?: string) {
    const slot = stepSlot(user, key);
    const { scope } = await this.leads.open(user);
    if (await wasTaken(this.prisma, slot, id)) {
      const done = await this.prisma.crmActivity.findFirst({ where: { id, companyId: scope.companyId }, select: { leadId: true } });
      if (done) return this.leads.getIfStillSeen(user, done.leadId);
    }
    const activity = await this.prisma.crmActivity.findFirst({ where: { id, type: 'FOLLOW_UP', lead: visibleLeads(scope) }, select: { leadId: true } });
    if (!activity) throw leadNotFound();
    await this.prisma.$transaction(async (tx) => {
      if (await holdStep(tx, slot, id)) return;
      await rememberStep(tx, slot, id);
      await this.leads.lockVisible(tx, scope, activity.leadId);
      await tx.crmActivity.update({
        where: { id },
        data: { changedAt: new Date(), ...(dto.dueAt ? { dueAt: new Date(dto.dueAt), remindedAt: null } : {}), ...(dto.done === undefined ? {} : { doneAt: dto.done ? new Date() : null }) },
      });
      await refreshFollowUp(tx, activity.leadId);
    });
    return this.leads.get(user, activity.leadId);
  }

  /** The person's own list for today: late ones, today's, and leads they got that nobody called yet. */
  async myDay(user: RequestUser) {
    const [overdue, today, fresh] = await Promise.all([
      this.mine(user, 'overdue'),
      this.mine(user, 'today'),
      this.leads.where(user, { view: 'mine' }).then(async ({ where, hidden }) => ({ hidden, rows: await this.prisma.crmLead.findMany({ where: { AND: [where, { firstContactAt: null, nextFollowUpAt: null, activities: { none: { type: 'CALL' } } }] }, include: LEAD_ROW, orderBy: { createdAt: 'desc' }, take: 50 }) })),
    ]);
    return { overdue, today, fresh: fresh.rows.map((row) => leadJson(row, fresh.hidden)) };
  }

  private async mine(user: RequestUser, view: 'overdue' | 'today') {
    const { where, scope, hidden } = await this.leads.where(user, { view });
    const rows = await this.prisma.crmLead.findMany({
      where: { AND: [where, { ownerId: scope.userId }] },
      include: { ...LEAD_ROW, activities: { where: { type: 'FOLLOW_UP', doneAt: null }, orderBy: { dueAt: 'asc' }, take: 1, select: { id: true, dueAt: true, body: true } } },
      orderBy: { nextFollowUpAt: 'asc' },
      take: 100,
    });
    return rows.map((row) => ({ ...leadJson(row, hidden), followUp: row.activities[0] ?? null }));
  }
}
