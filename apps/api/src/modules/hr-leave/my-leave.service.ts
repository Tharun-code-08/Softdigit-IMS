import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { lockPeople } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { alreadyDecided, requestNotFound } from '../attendance/correction-refusals';
import { firstDayToAsk, latestDay, SHOWN_MONTHS } from '../attendance/correction-requests';
import { MeService, type Headers, type Me } from '../attendance/me.service';
import { notAnEmployee } from '../attendance/punch-refusals';
import { readPhoneTime } from '../attendance/punch';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { PATIENT } from '../hr-setup/hr-setup-changes';
import { isClosedFor } from '../hr-setup/month-lock';
import { assertOpenDay, firstOpenDay, period, refused } from '../hr-setup/refusals';
import { versionOn } from '../hr-setup/shift-times';
import { formatDay } from '../payroll/pay-lines';
import { asOfDay, balancesOf } from './balance';
import { addAskedLeave, notEnoughOn, saveRecorded } from './leave-asked';
import type { LeaveAsk } from './leave-halves';
import { assertPart, isTooMuch, loadPlanning, tooMuch, whatItTakes, whyNotPossible } from './leave-plan';
import { leaveNotHere, sentBefore, TO_THEM, tooFarBack, typeNotOffered } from './leave-refusals';
import { LeaveRequestsService } from './leave-requests.service';
import type { StepBefore } from './leave-writes';
import { leaveYearOf } from './leave-year';
import { leaveFactsOf, loadLeavePeople, lockLeave, readLeaveFacts, type LeaveFacts } from './leave.loader';
import type { AskCountDto, LeaveAskDto, MyLeaveDetailDto, MyLeaveDto, MyLeavePageDto, SendLeaveDto } from './my-leave.dto';
import { askCounts, workOnHalves } from './request-counts';
import { firstDayFor, loadRequestPeople } from './request-people';
import { loginNames, loginsIn, OLDEST_FIRST, stepViews } from './request-steps';
import { cancelRequest, keptRules, lockRequest, waitsFor } from './request-store';
import { whoHasIt } from './request-turn';

type Tx = Prisma.TransactionClient;
const MOST_DAYS = 190;
/** Older than this, or in the future, the clock of the phone is wrong. */
const PHONE_TIME = 7 * 24 * 60 * 60_000;
const WITH_LEAVE = { leave: { include: { type: { select: { id: true, name: true, shortName: true } } } }, steps: { orderBy: OLDEST_FIRST }, decidedBy: { select: { name: true } } } satisfies Prisma.HrRequestInclude;
type Row = Prisma.HrRequestGetPayload<{ include: typeof WITH_LEAVE }>;

/** The leave of the person in the HR app: what they have left, what they ask for, and what became of it. The server counts, and the app shows it. */
@Injectable()
export class MyLeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly me: MeService,
    private readonly requests: LeaveRequestsService,
  ) {}

  async list(user: RequestUser, headers: Headers): Promise<MyLeavePageDto> {
    const { me, facts } = await this.open(user, headers);
    const { companyId, employeeId } = me;
    const { types, start, today } = facts;
    const since = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - SHOWN_MONTHS, today.getUTCDate()));
    const [settings, [person], rows] = await Promise.all([
      loadCompanyRules(this.prisma, companyId), loadLeavePeople(this.prisma, companyId, [employeeId]),
      this.prisma.hrRequest.findMany({ where: { companyId, employeeId, kind: 'LEAVE', OR: [{ receivedAt: { gte: since } }, { leave: { lastDay: { gte: since } } }] }, orderBy: [{ leave: { firstDay: 'desc' } }, { askedAt: 'desc' }, { id: 'desc' }], include: WITH_LEAVE }),
    ]);
    if (!person) throw notAnEmployee();
    const asOf = asOfDay(person, start, today);
    const { from, to } = leaveYearOf(asOf, start.yearStart);
    const firstDay = await firstDayFor(this.prisma, companyId, employeeId, latestDay(firstDayToAsk(settings, today), start.from, person.joiningDate));
    return { balances: balancesOf(person, types, start, asOf), leaveYear: { from: formatDay(from), to: formatDay(to) }, firstDay: formatDay(firstDay), requests: await this.tell(me, facts, rows) };
  }

  /** What it would take, and who would decide. Nothing is saved. */
  async preview(user: RequestUser, headers: Headers, { typeId, ...dates }: LeaveAskDto): Promise<AskCountDto> {
    const { me, facts } = await this.open(user, headers);
    const { companyId, employeeId, timeZone } = me;
    const { ask, takes, waits, people, refuses } = await this.plan(this.prisma, me, facts, { requestId: randomUUID(), typeId, dates });
    const workOf = await workOnHalves(this.prisma, companyId, employeeId, timeZone, [ask]);
    return { ...takes.count, work: workOf(ask), enough: !refuses || !isTooMuch(takes), decides: waits && people.viewOf(waits) };
  }

  /** The same key gives the same request. An Owner decides about nobody's leave but their own: it counts at once. */
  async ask(user: RequestUser, headers: Headers, { key, reason, phoneTime, typeId, ...dates }: SendLeaveDto): Promise<MyLeaveDto> {
    const { me } = await this.open(user, headers);
    const { companyId, employeeId, userId } = me;
    const phone = readPhoneTime(phoneTime);
    if (!phone) throw refused('phoneTime', 'Send a time like 2026-12-24T08:58:03.120+05:30.');
    const id = await this.prisma.$transaction(async (tx) => {
      await lockLeave(tx, companyId, [employeeId]);
      const known = await tx.hrRequest.findUnique({ where: { employeeId_key: { employeeId, key } }, include: WITH_LEAVE });
      if (known) {
        if (!isSame(known, { typeId, reason, ...dates })) throw sentBefore();
        return known.id;
      }
      const facts = await readLeaveFacts(tx, companyId, leaveNotHere);
      const requestId = randomUUID();
      const { ask, takes, waits, person, refuses } = await this.plan(tx, me, facts, { requestId, typeId, dates });
      if (person.userId !== userId) throw notAnEmployee();
      if (refuses && isTooMuch(takes)) throw tooMuch(takes);
      const now = new Date();
      const askedAt = phone <= now && now.getTime() - phone.getTime() <= PHONE_TIME ? phone : now;
      const entry = { companyId, facts, now, askedAt, key, typeId, ask, reason };
      const planned = { requestId, person, settled: takes.settled, count: takes.count };
      if (waits) await addAskedLeave(tx, { ...entry, filedBy: null, planned: [{ ...planned, waitsFor: waits }] });
      else await saveRecorded(tx, user, { ...entry, planned: [planned] });
      return requestId;
    }, PATIENT);
    return this.told(me, id);
  }

  async one(user: RequestUser, headers: Headers, id: string): Promise<MyLeaveDetailDto> {
    const { me, facts } = await this.open(user, headers);
    const row = await this.rowOf(me, id);
    const [nameOf, [leave]] = await Promise.all([loginNames(this.prisma, loginsIn(row.steps)), this.tell(me, facts, [row])]);
    return { ...leave, steps: stepViews(row, row.steps, nameOf) };
  }

  /** Takes back what waits, and cancels approved leave until the day before it starts. A second time gives the same answer. */
  async cancel(user: RequestUser, headers: Headers, id: string): Promise<MyLeaveDto> {
    const { me } = await this.open(user, headers);
    const { companyId, employeeId, userId } = me;
    await this.rowOf(me, id);
    const isApproved = await this.prisma.$transaction(async (tx) => {
      await lockPeople(tx, companyId, [employeeId]);
      await lockRequest(tx, companyId, id);
      const { status, steps, decidedAt, decidedBy } = await tx.hrRequest.findUniqueOrThrow({ where: { id }, include: WITH_LEAVE });
      if (status === 'REJECTED') throw alreadyDecided({ status, by: decidedBy?.name ?? null, at: decidedAt!.toISOString() });
      if (status === 'WAITING') await cancelRequest(tx, { id, companyId }, { kind: 'CANCELLED', by: userId, now: new Date(), before: (steps.find(({ before }) => before)?.before as StepBefore | undefined) });
      return status === 'APPROVED';
    }, PATIENT);
    if (isApproved) {
      await this.requests.cancelOwn(user, id).catch(async (error: unknown) => {
        // Pressed twice at the same moment.
        if ((await this.rowOf(me, id)).status !== 'CANCELLED') throw error;
      });
    }
    return this.told(me, id);
  }

  private async open(user: RequestUser, headers: Headers): Promise<{ me: Me; facts: LeaveFacts }> {
    const me = await this.me.get(user, headers);
    if (!(await this.flags.isEnabled(me.companyId, 'hr-leave'))) throw leaveNotHere();
    return { me, facts: await leaveFactsOf(this.prisma, me.companyId, leaveNotHere) };
  }

  /** What the person asks for, what it would take, and who would have it. Refuses what cannot be. */
  private async plan(db: Tx | PrismaService, { companyId, employeeId }: Me, facts: LeaveFacts, { requestId, typeId, dates }: { requestId: string; typeId: string; dates: Omit<LeaveAskDto, 'typeId'> }) {
    const [from, to] = period(dates, MOST_DAYS);
    const ask: LeaveAsk = { from, to, part: dates.part, takenOut: [] };
    const settings = await loadCompanyRules(db, companyId);
    const type = facts.types.find((one) => one.id === typeId);
    if (!type || type.archived || versionOn(type.versions, from)?.onlyHr) throw typeNotOffered();
    const firstToAsk = firstDayToAsk(settings, facts.today);
    if (from < facts.start.from) assertOpenDay('from', dates.from, facts.today, facts.start.from);
    if (from < firstToAsk) throw tooFarBack(firstToAsk);
    assertOpenDay('to', dates.to, facts.today);
    assertPart(ask, type);

    const [planning, people] = await Promise.all([loadPlanning(db, companyId, facts, [employeeId], ask), loadRequestPeople(db, companyId, [employeeId])]);
    const person = planning.people.get(employeeId);
    if (!person) throw notAnEmployee();
    const wanted = { requestId, typeId, ask };
    const takes = whatItTakes(planning, person, wanted);
    const problem = whyNotPossible(planning, person, wanted, takes, TO_THEM);
    if (problem) throw problem;
    const { path } = keptRules(settings, 'LEAVE', facts.today, true);
    // A manager could only be refused: the month has to be opened first, and that is for HR. Not for a day that takes no leave.
    const isPastManagers = await isClosedFor(db, companyId, employeeId, takes.settled.added.map(({ date }) => date));
    const waits = whoHasIt({ path, person: people.personOf(employeeId), filedBy: null, isPastManagers }, people.peopleOf(employeeId, null));
    return { ask, takes, waits, people, person, refuses: notEnoughOn(settings, facts.today) === 'REFUSE' };
  }

  private async rowOf({ companyId, employeeId }: Me, id: string): Promise<Row> {
    const row = await this.prisma.hrRequest.findFirst({ where: { id, companyId, employeeId, kind: 'LEAVE' }, include: WITH_LEAVE });
    if (!row) throw requestNotFound();
    return row;
  }

  private async told(me: Me, id: string): Promise<MyLeaveDto> {
    return (await this.tell(me, await leaveFactsOf(this.prisma, me.companyId, leaveNotHere), [await this.rowOf(me, id)]))[0];
  }

  private async tell({ companyId, employeeId, userId, timeZone }: Me, facts: LeaveFacts, rows: Row[]): Promise<MyLeaveDto[]> {
    if (!rows.length) return [];
    const people = await loadRequestPeople(this.prisma, companyId, [employeeId]);
    const waitingFor = new Map(rows.map((row) => [row.id, row.waitingAs && people.viewOf(waitsFor(row))]));
    const counts = await askCounts(this.prisma, { companyId, facts, timeZone }, employeeId, rows, (id) => waitingFor.get(id)!);
    const waiting = rows.filter(({ status }) => status === 'WAITING').map(({ leave }) => leave!);
    const closed = waiting.length ? await this.prisma.hrLockedDay.findMany({ where: { companyId, employeeId, standing: true, OR: waiting.map(({ firstDay, lastDay }) => ({ date: { gte: firstDay, lte: lastDay } })) }, select: { date: true } }) : [];
    return rows.map(({ id, leave, status, reason, steps }) => {
      const { typeId, type, firstDay, lastDay, part } = leave!;
      const isEntered = steps.some(({ kind, byId }) => (kind === 'FILED' || kind === 'RECORDED') && byId !== userId);
      const count = counts.get(id)!;
      const free = new Set(count.notCounted.map(({ date }) => date));
      return { id, typeId, type, from: formatDay(firstDay), to: formatDay(lastDay), part, status, count, reason: isEntered ? null : reason, waitingFor: waitingFor.get(id)!, cancel: cancelOf(status, firstDay, lastDay, facts.today), monthClosed: status === 'WAITING' && closed.some(({ date }) => date >= firstDay && date <= lastDay && !free.has(formatDay(date))) };
    });
  }
}

function cancelOf(status: Row['status'], first: Date, last: Date, today: Date): MyLeaveDto['cancel'] {
  if (status === 'WAITING' || (status === 'APPROVED' && today < first)) return 'HERE';
  return status === 'APPROVED' && last >= firstOpenDay(today) ? 'ASK_HR' : 'NONE';
}

/** By what the person sent: HR can have changed the dates since. */
function isSame({ kind, leave, reason, steps }: Row, asked: LeaveAskDto & { reason: string }): boolean {
  if (kind !== 'LEAVE' || !leave) return false;
  const sent = (steps.find(({ kind: of }) => of === 'SENT')?.before as StepBefore | undefined) ?? { from: formatDay(leave.firstDay), to: formatDay(leave.lastDay), part: leave.part };
  return leave.typeId === asked.typeId && reason === asked.reason && sent.from === asked.from && sent.to === asked.to && sent.part === asked.part;
}
