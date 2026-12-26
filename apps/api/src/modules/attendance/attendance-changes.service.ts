import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma, type HrRequestStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { HrOffice, type HrRules } from '../../common/auth/hr-office.service';
import { lockEmployee } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type AttendanceAction, type HrChange } from '../employees/hr-history';
import { deciderOf } from '../hr-leave/request-decider';
import { loadRequestPeople } from '../hr-leave/request-people';
import { answerRequest, lockRequest, nextAfter, waitsFor } from '../hr-leave/request-store';
import { whyNotTheirs } from '../hr-leave/request-turn';
import { assertOpen, closedDays, shareMonths } from '../hr-setup/month-lock';
import { refused } from '../hr-setup/refusals';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import type { DecideRequestsDto } from './approvals.dto';
import type { AttendanceDayOfDto, ChangeDto, ConfirmEndsDto, CorrectDaysDto, DecidePunchesDto, KeepDayDto, KeepDto } from './attendance.dto';
import { standing, type Correction } from './corrections';
import { basisOn, CHANGED_SINCE, clockTime, correctDays, correctionChanges, isOpen, momentAfter, seenOf, undoneChanges, whyNotConfirmed, whyNotKept, type Answer, type Change, type Clock } from './day-changes';
import { monthDay, type MonthDay } from './day-counts';
import type { Day } from './day-result';
import { openClock } from './extra-days';
import { addDays, loadDays, monthOf, type PersonDays } from './person-days';
import { NOT_AN_OPEN_DAY, whyNoCorrection, whyNoResult } from './typed-times';

type Tx = Prisma.TransactionClient;
/** One person whose record is locked, and the time after the lock was given. */
/** `closed`: the days asked about whose month is closed, each with the sentence that says so. */
type Locked = Clock & { tx: Tx; companyId: string; employeeId: string; closed: ReadonlyMap<string, string> };
/** One line of the history. */
type Entry = { action: AttendanceAction; changes: HrChange[]; reason?: string };
/** A day or a check-in that HR asked to change. */
type Item = { employeeId: string; date: string };
/** What the history says about a change to many people. */
type Step = { action: AttendanceAction; reason?: string; notFound?: string; /** Each item is refused by itself where it is not theirs to decide. */ isInApp?: boolean; /** A no changes no day, so it is possible in a closed month too. */ changesNoDay?: boolean; /** The work itself asks whether the days are closed. */ asksItself?: boolean };
/** What was changed is one line of the history, or the lines of `entries` where each item has one of its own. */
type Done = { answers: Answer[] } & ({ changes: HrChange[] } | { entries: Entry[] });
type Work<T extends Item> = (locked: Locked, items: T[]) => Promise<Done>;
/** One request; without `entry` it was not decided. */
type DecidedItem = { answer: Answer; entry?: Entry; correctionId?: string };
const WITH_LINE = { line: { include: { steps: { where: { kind: 'FILED' }, select: { byId: true } } } } } satisfies Prisma.HrCorrectionRequestInclude;
type Asked = Prisma.HrCorrectionRequestGetPayload<{ include: typeof WITH_LINE }>;

export type Result = { employeeId: string; name: string; date: string; ok: boolean; problem: string | null; before: MonthDay | null; after: MonthDay | null; seen?: string };
/** With a line for each day or check-in, in the order they were sent. */
export type Results = { done: number; results: Result[] };

export const NO_PERSON = 'This person was not found. Load the page again.';
const NO_CHECK_IN = 'This check-in was not found. Load the page again.';
const NO_REQUEST = 'This request was not found. Load the page again.';
export const OWN = 'This is your own record. Only the Owner can change it.';
const NOT_THEIRS = { OWN_RECORD: OWN, OWNER_ONLY: 'This person works for HR. Only the Owner can decide about it.', NOT_THEIRS: 'Somebody else has this request now.' } as const;
export const NOT_SAVED = 'This was not saved. Try it again.';
const ALREADY_DECIDED = 'Already decided by someone else.';
/** Why nobody decides about a request any more. */
const NOT_WAITING: Record<HrRequestStatus, string | null> = { WAITING: null, APPROVED: ALREADY_DECIDED, REJECTED: ALREADY_DECIDED, CANCELLED: 'The person has taken this request back.' };
const OTHER_HOURS = 'The shift of this day is another one now, so these times mean other hours. Enter them by hand, and reject the request.';
const REQUEST_FIRST = 'This person has asked for a correction of this day. Decide the request first.';
export const TOO_OLD = 'This day is before the first day of last month, so it cannot be changed any more.';

/** Waiting for a check-in of the person, or for somebody else in HR, counts too. */
export const WAITS = { maxWait: 20_000, timeout: 20_000 };

/**
 * What HR changes about the days of people. What came from the phone stays as it is, and every change lies beside it. For each
 * person the record is locked, their days are read again, and only then it is decided and written.
 */
@Injectable()
export class AttendanceChangesService {
  private readonly logger = new Logger(AttendanceChangesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** Accepts or rejects check-ins. */
  async decide(user: RequestUser, { ids, verdict, reason, undecided }: DecidePunchesDto): Promise<Results> {
    if (verdict === 'REJECTED' && !reason) throw refused('reason', 'Write why. The person reads it.');
    const companyId = requireCompanyId(user);
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const rows = await this.prisma.hrPunch.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, employeeId: true, time: true } });
    // The day of the tap, until the day it belongs to is known.
    const found = new Map(rows.map(({ id, employeeId, time }) => [id, { id, employeeId, date: formatDay(businessDate(time, timeZone)) }]));
    const items = ids.map((id) => found.get(id) ?? { id, employeeId: '', date: '' });

    const action = verdict === 'ACCEPTED' ? 'CHECK_INS_ACCEPTED' : 'CHECK_INS_REJECTED';
    // Whether the day is closed is asked below, of the day that the check-in belongs to.
    return this.save(user, items, { action, reason: reason || undefined, notFound: NO_CHECK_IN, asksItself: true }, async (locked, punches) => {
      const theirs = await this.daysAround(locked, punches);
      // A check-in can belong to the day beside that of its tap.
      const closed = await closedDays(locked.tx, companyId, locked.employeeId, theirs?.days.map(({ date }) => date) ?? []);
      const decided: Prisma.HrPunchDecisionCreateManyInput[] = [];
      const changes: HrChange[] = [];
      const answers = punches.map(({ id, date: tapped }): Answer => {
        const day = theirs?.days.find(({ punches: ofDay }) => ofDay.some((punch) => punch.id === id));
        if (!theirs || !day || day.date < locked.firstDay) return { date: day?.date ?? tapped, problem: TOO_OLD };
        const { date } = day;
        const isClosed = closed.get(date);
        if (isClosed) return { date, problem: isClosed };
        const { kind, time, state } = day.punches.find((punch) => punch.id === id)!;
        const { refused: cameRefused, decision } = theirs.facts.punches.find((punch) => punch.id === id)!;
        if (undecided && decision) return { date, problem: ALREADY_DECIDED };
        if (verdict === 'ACCEPTED' && cameRefused && !reason) return { date, problem: 'This check-in was refused. Write why you accept it.' };
        decided.push({ companyId, punchId: id, verdict, reason: reason || null, decidedAt: momentAfter(theirs.facts, locked.now), decidedById: user.id });
        changes.push(dated(date), { field: kind === 'IN' ? 'checkIn' : 'checkOut', from: null, to: clockTime(time, locked.timeZone) }, { field: 'decision', from: state, to: verdict });
        return { date };
      });
      await locked.tx.hrPunchDecision.createMany({ data: decided });
      return { answers, changes };
    });
  }

  /** Confirms the automatic end of days on which nobody checked out. */
  async confirm(user: RequestUser, { days: ends }: ConfirmEndsDto): Promise<Results> {
    return this.save(user, ends, { action: 'DAY_ENDS_CONFIRMED' }, async (locked, theirEnds) => {
      const { tx, companyId, employeeId, now, timeZone } = locked;
      const open = theirEnds.filter((end) => isOpen(end, locked)).map(({ date }) => parseDay(date));
      // From the first of the month: the forgotten check-outs before the day are counted.
      const theirs = open.length ? await this.daysOf(locked, monthOf(earliest(open))[0], latest(open)) : undefined;
      const requests = await tx.hrCorrectionRequest.findMany({ where: { companyId, employeeId, date: { in: open }, status: 'WAITING' }, select: { date: true } });
      const asked = new Set(requests.map(({ date }) => formatDay(date)));
      const changes: HrChange[] = [];
      const answers: Answer[] = [];
      for (const { date, time } of theirEnds) {
        const day = theirs && isOpen({ date }, locked) ? theirs.days.find((one) => one.date === date)! : null;
        const problem = !day ? NOT_AN_OPEN_DAY : asked.has(date) ? REQUEST_FIRST : whyNotConfirmed(day, theirs!.days, { seen: new Date(time), alone: ends.length === 1 }, locked);
        answers.push(problem ? { date, problem } : { date });
        if (problem) continue;
        const end = { companyId, time: new Date(day!.closedAt!), confirmedAt: momentAfter(theirs!.facts, now), confirmedById: user.id };
        await tx.hrConfirmedEnd.upsert({ where: { employeeId_date: { employeeId, date: parseDay(date) } }, create: { ...end, employeeId, date: parseDay(date) }, update: end });
        changes.push(dated(date), { field: 'closedAt', from: null, to: clockTime(day!.closedAt, timeZone) });
      }
      return { answers, changes };
    });
  }

  /** Types times or sets a result for days. With `preview` nothing is saved. */
  async correct(user: RequestUser, { days, change: sent, reason, preview }: CorrectDaysDto): Promise<Results> {
    const change = changeOf(sent);
    if (preview) return this.preview(user, days, change);
    if (!reason) throw refused('reason', 'Write why.');
    return this.save(user, days, { action: 'DAYS_CORRECTED', reason }, async (locked, theirDays) => {
      const { tx, companyId, employeeId, timeZone } = locked;
      const seen = new Map(theirDays.flatMap((day) => (day.seen ? [[day.date, day.seen] as const] : [])));
      const { answers, lines } = correctDays(await this.openDaysOf(locked, theirDays), theirDays.map(({ date }) => date), change, reason, locked, seen);
      await tx.hrDayCorrection.createMany({ data: [...lines].map(([date, line]) => ({ ...rowOf(line), companyId, employeeId, date: parseDay(date), correctedById: user.id })) });
      const changes = answers.flatMap(({ date, before }) => {
        const line = lines.get(date);
        return line ? [dated(date), ...correctionChanges(line, before!, timeZone)] : [];
      });
      return { answers, changes };
    });
  }

  /**
   * Says yes or no to requests for a correction. A yes corrects the day as it is now, with the reason of the person; that of a
   * manager after whom HR decides only hands the request on. `isInApp`: a manager decides, so the pages of HR stay closed.
   */
  async decideRequests(user: RequestUser, { ids, decision, comment: written }: DecideRequestsDto, { isInApp = false } = {}): Promise<Results> {
    const comment = written || null;
    if (decision === 'REJECTED' && !comment) throw refused('comment', 'Write why. The person reads it.');
    const companyId = requireCompanyId(user);
    const asked = [...new Set(ids.map((id) => id.toLowerCase()))];
    const rows = await this.prisma.hrCorrectionRequest.findMany({ where: { companyId, id: { in: asked } }, select: { id: true, employeeId: true, date: true } });
    const found = new Map(rows.map(({ id, employeeId, date }) => [id, { id, employeeId, date: formatDay(date) }]));
    const items = asked.map((id) => found.get(id) ?? { id, employeeId: '', date: '' });

    const action = decision === 'APPROVED' ? 'REQUEST_APPROVED' : 'REQUEST_REJECTED';
    const rules = await this.hrOffice.rulesFor(user);
    return this.save(user, items, { action, notFound: NO_REQUEST, isInApp, changesNoDay: decision === 'REJECTED' }, async (locked, theirItems) => {
      const { tx, employeeId, now } = locked;
      for (const id of theirItems.map((item) => item.id).sort()) await lockRequest(tx, companyId, id);
      const theirRequests = await tx.hrCorrectionRequest.findMany({ where: { companyId, employeeId, id: { in: theirItems.map(({ id }) => id) } }, include: WITH_LINE });
      const people = await loadRequestPeople(tx, companyId, [employeeId]);
      const person = people.personOf(employeeId);
      const by = deciderOf(user, rules, { id: employeeId, userId: person.userId });
      const requests = new Map(theirRequests.map((request) => [request.id, request]));
      const theirs = decision === 'APPROVED' ? await this.openDaysOf(locked, theirItems) : undefined;
      const answers: Answer[] = [];
      const entries: Entry[] = [];
      for (const { id, date } of theirItems) {
        const request = requests.get(id);
        const line = request?.line;
        const refusal = line && line.status === 'WAITING' ? whyNotTheirs({ waitsFor: waitsFor(line), path: line.path!, person }, by) : null;
        const problem = line ? (NOT_WAITING[line.status] ?? (refusal && NOT_THEIRS[refusal])) : NO_REQUEST;
        if (!request || problem) {
          answers.push({ date, problem: problem ?? NO_REQUEST });
          continue;
        }
        const filedBy = request.line.steps[0]?.byId ?? null;
        const next = nextAfter(request.line, by, decision, { person, people: people.peopleOf(employeeId, filedBy), filedBy });
        if (next) {
          await answerRequest(tx, request.line, by, { decision, comment, now }, next);
          answers.push({ date });
          continue;
        }
        const { answer, entry, correctionId } = decision === 'APPROVED' ? await this.correctAsAsked(user, locked, theirs, request, comment) : rejected(request, comment!, locked);
        answers.push(answer);
        if (!entry) continue;
        entries.push(entry);
        await answerRequest(tx, request.line, by, { decision, comment, now }, next);
        await tx.hrCorrectionRequest.update({ where: { id }, data: { status: decision, decidedAt: now, decidedById: user.id, comment, correctionId } });
      }
      return { answers, entries };
    });
  }

  /** The correction that a person asked for. */
  private async correctAsAsked(user: RequestUser, locked: Locked, theirs: PersonDays | undefined, request: Asked, comment: string | null): Promise<DecidedItem> {
    const { tx, companyId, employeeId, timeZone } = locked;
    const { answer, line } = asAsked(theirs, request, locked);
    if (!line) return { answer };
    await tx.hrDayCorrection.create({ data: { ...rowOf(line), companyId, employeeId, date: request.date, correctedById: user.id } });
    const changes = [dated(answer.date), ...correctionChanges(line, answer.before!, timeZone), ...(comment ? [{ field: 'comment', from: null, to: comment }] : [])];
    return { answer, entry: { action: 'REQUEST_APPROVED', changes, reason: request.reason }, correctionId: line.id };
  }

  /** The same for everybody at once, without a lock. */
  private async preview(user: RequestUser, days: AttendanceDayOfDto[], change: Change): Promise<Results> {
    const { companyId, office } = await this.open(user);
    const [people, clock] = await Promise.all([this.peopleOf(companyId, days), clockOf(this.prisma, companyId)]);
    const open = days.filter((day) => isOpen(day, clock)).map(({ date }) => parseDay(date));
    const daysOf = open.length ? await loadDays(this.prisma, { ...clock, companyId, employeeIds: [...people.keys()], from: earliest(open), to: latest(open) }) : new Map<string, PersonDays>();
    const answers = new Map<Item, Answer>();
    for (const [employeeId, theirDays] of groupBy(days, (day) => day.employeeId)) {
      const person = people.get(employeeId);
      const theirs = daysOf.get(employeeId);
      const made = person && !office.isOwn(person)
        ? correctDays(theirs, theirDays.map(({ date }) => date), change, '', clock).answers.map((answer) => (answer.before ? { ...answer, seen: seenOf(theirs!, answer.before) } : answer))
        : same(theirDays, person ? OWN : NO_PERSON);
      theirDays.forEach((day, index) => answers.set(day, made[index]));
    }
    return resultsOf(days, people, answers);
  }

  /** Takes a correction back. The one before it counts again. */
  undo(user: RequestUser, id: string): Promise<{ ok: true }> {
    return this.changeStanding(user, id, async ({ tx, now, timeZone }, line, { date }, { facts: { corrections }, daysWith }) => {
      await tx.hrDayCorrection.update({ where: { id }, data: { undoneAt: now, undoneById: user.id } });
      const [after] = daysWith(new Map([[date, corrections.get(date)!.filter((one) => one.id !== id)]]));
      return { action: 'CORRECTION_UNDONE', changes: undoneChanges(line, after, timeZone) };
    });
  }

  /** "Keep it": the same correction once more, made for the day as it is now. */
  keep(user: RequestUser, id: string, { seen }: KeepDto = {}): Promise<{ ok: true }> {
    return this.changeStanding(user, id, async (locked, line, day, theirs) => {
      const { facts } = theirs;
      const problem = whyNoCorrection(day, locked) ?? (line.kind === 'RESULT' ? whyNoResult(day, line) : null);
      if (problem) throw new ConflictException(problem);
      if (seen && seen !== seenOf(theirs, day)) throw new ConflictException(CHANGED_SINCE);
      if (!day.corrected?.lookAgain) throw new ConflictException('Nothing has changed on this day since it was corrected.');
      if (day.corrected.lookAgain === 'TIMES_AFTER_RESULT' && line.kind === 'TIMES') throw new ConflictException('The result is older than these times. Keep the result, or undo it.');
      const { tx, companyId, employeeId, now, timeZone } = locked;
      const kept: Correction = { ...line, id: randomUUID(), at: momentAfter(facts, now), basis: basisOn(facts, day.date) };
      await tx.hrDayCorrection.create({ data: { ...rowOf(kept), companyId, employeeId, date: parseDay(day.date), correctedById: user.id } });
      return { action: 'CORRECTION_KEPT', changes: correctionChanges(line, null, timeZone), reason: line.reason };
    });
  }

  /** "Keep the day": HR has looked at it and leaves it as it is. It counts until something about the day changes. */
  async keepDay(user: RequestUser, { employeeId, date }: Item, { reason, seen }: KeepDayDto): Promise<{ ok: true }> {
    const open = await this.open(user);
    return this.changeDay(user, open, { employeeId, date }, () => new NotFoundException(NO_PERSON), async (locked, theirsOf) => {
      if (!isOpen({ date }, locked)) throw new ConflictException(NOT_AN_OPEN_DAY);
      const theirs = await theirsOf();
      const [day] = theirs.days;
      if (seen !== seenOf(theirs, day)) throw new ConflictException(CHANGED_SINCE);
      const problem = whyNotKept(day);
      if (problem) throw new ConflictException(problem);
      const { tx, companyId, now } = locked;
      if (await tx.hrCorrectionRequest.count({ where: { companyId, employeeId, date: parseDay(date), status: 'WAITING' } })) throw new ConflictException(REQUEST_FIRST);
      const basis = basisOn(theirs.facts, date) as Prisma.InputJsonObject;
      await tx.hrDayKept.create({ data: { companyId, employeeId, date: parseDay(date), reason, basis, keptAt: momentAfter(theirs.facts, now), keptById: user.id } });
      return { action: 'DAY_KEPT', changes: [], reason };
    });
  }

  /** Works on a correction that counts: the newest one of its kind on its day. */
  private async changeStanding(user: RequestUser, id: string, work: (locked: Locked, line: Correction, day: Day, theirs: PersonDays) => Promise<Entry>): Promise<{ ok: true }> {
    const open = await this.open(user);
    const row = await this.prisma.hrDayCorrection.findFirst({ where: { id, companyId: open.companyId }, select: { employeeId: true, date: true } });
    if (!row) throw noCorrection();
    const date = formatDay(row.date);
    return this.changeDay(user, open, { employeeId: row.employeeId, date }, noCorrection, async (locked, theirsOf) => {
      if (date < locked.firstDay) throw new ConflictException(TOO_OLD);
      const theirs = await theirsOf();
      const { times, result } = standing(theirs.facts.corrections.get(date) ?? []);
      const line = [times, result].find((one) => one?.id === id);
      if (!line) throw new ConflictException('This correction does not count any more. Load the page again.');
      return work(locked, line, theirs.days[0], theirs);
    });
  }

  /** Works on one day of one person whose record is locked, and writes the history. `theirsOf` reads the day as it is then. */
  private async changeDay(
    user: RequestUser, { companyId, office }: { companyId: string; office: HrRules }, { employeeId, date }: Item, missing: () => Error,
    work: (locked: Locked, theirsOf: () => Promise<PersonDays>) => Promise<Entry>,
  ): Promise<{ ok: true }> {
    const { action } = await this.prisma.$transaction(async (tx) => {
      await shareMonths(tx, companyId);
      const employee = await lockEmployee(tx, companyId, employeeId);
      if (!employee) throw missing();
      office.assertNotOwn(employee);
      await assertOpen(tx, companyId, [employeeId], [{ from: parseDay(date), to: parseDay(date) }]);
      const locked: Locked = { ...(await clockOf(tx, companyId)), tx, companyId, employeeId, closed: new Map() };
      const entry = await work(locked, async () => (await this.daysOf(locked, parseDay(date), parseDay(date)))!);
      await recordHrChange(tx, user, { ...entry, employeeId, changes: [dated(date), ...entry.changes] });
      return entry;
    }, WAITS);
    await this.log(user, action, [{ employeeId, date }]);
    return { ok: true };
  }

  /**
   * One transaction for each person, so that one who fails does not undo the others, and always in the same order. `work`
   * answers for each item of the person, in their order.
   */
  private async save<T extends Item>(user: RequestUser, items: T[], step: Step, work: Work<T>): Promise<Results> {
    const { companyId, office } = await this.open(user, step.isInApp);
    const people = await this.peopleOf(companyId, items);
    const itemsOf = groupBy(items, ({ employeeId }) => employeeId);
    const answers = new Map<Item, Answer>();
    for (const employeeId of [...itemsOf.keys()].sort()) {
      const theirs = itemsOf.get(employeeId)!;
      const made = people.has(employeeId) ? await this.saveOne(user, office, { companyId, employeeId }, theirs, step, work) : same(theirs, step.notFound ?? NO_PERSON);
      theirs.forEach((item, index) => answers.set(item, made[index]));
    }
    const results = resultsOf(items, people, answers);
    if (results.done) await this.log(user, step.action, results.results.filter(({ ok }) => ok));
    return results;
  }

  private async saveOne<T extends Item>(user: RequestUser, office: HrRules, who: Pick<Locked, 'companyId' | 'employeeId'>, items: T[], { action, reason, changesNoDay, asksItself }: Step, work: Work<T>): Promise<Answer[]> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await shareMonths(tx, who.companyId);
        const employee = await lockEmployee(tx, who.companyId, who.employeeId);
        if (!employee) return same(items, NO_PERSON);
        if (office.isOwn(employee)) return same(items, OWN);
        const closed = changesNoDay || asksItself ? new Map<string, string>() : await closedDays(tx, who.companyId, who.employeeId, items.map(({ date }) => date));
        const open = items.filter(({ date }) => !closed.has(date));
        const done = open.length ? await work({ ...(await clockOf(tx, who.companyId)), ...who, tx, closed }, open) : { answers: [], entries: [] };
        const entries = 'entries' in done ? done.entries : done.changes.length ? [{ action, changes: done.changes, reason }] : [];
        for (const entry of entries) await recordHrChange(tx, user, { ...entry, employeeId: who.employeeId });
        return items.map((item) => (closed.has(item.date) ? { date: item.date, problem: closed.get(item.date) } : done.answers[open.indexOf(item)]));
      }, WAITS);
    } catch (error) {
      // The people before this one are saved, so the answer has to say what was done.
      this.logger.error('A change to the attendance of one person was not saved', error instanceof Error ? error.stack : String(error));
      return same(items, NOT_SAVED);
    }
  }

  private async open(user: RequestUser, isInApp = false): Promise<{ companyId: string; office: HrRules }> {
    const companyId = requireCompanyId(user);
    const office = await this.hrOffice.rulesFor(user);
    if (!isInApp) office.assertMayChangePeople();
    return { companyId, office };
  }

  private async peopleOf(companyId: string, items: Item[]): Promise<Map<string, { id: string; name: string; userId: string | null }>> {
    // Without a person: a check-in that was not found.
    const ids = [...new Set(items.flatMap(({ employeeId }) => employeeId || []))];
    const people = await this.prisma.employee.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, name: true, userId: true } });
    return new Map(people.map((person) => [person.id, person]));
  }

  private async daysOf({ tx, ...asked }: Locked, from: Date, to: Date): Promise<PersonDays | undefined> {
    return (await loadDays(tx, { ...asked, employeeIds: [asked.employeeId], from, to })).get(asked.employeeId);
  }

  /** From the first to the last of the days that can be changed. */
  private async openDaysOf(locked: Locked, items: Item[]): Promise<PersonDays | undefined> {
    const open = items.filter((item) => isOpen(item, locked)).map(({ date }) => parseDay(date));
    return open.length ? this.daysOf(locked, earliest(open), latest(open)) : undefined;
  }

  /** With the days that the taps of these days can belong to: at most two days beside them. */
  private async daysAround(locked: Locked, taps: Item[]): Promise<PersonDays | undefined> {
    const days = taps.map(({ date }) => parseDay(date)).filter((day) => formatDay(addDays(day, 2)) >= locked.firstDay);
    return days.length ? this.daysOf(locked, addDays(earliest(days), -2), addDays(latest(days), 2)) : undefined;
  }

  /** Who and which days, and nothing of what was changed or why: that is in the history, which only HR reads. */
  private log(user: RequestUser, event: AttendanceAction, done: Item[]) {
    const unique = (values: string[]) => [...new Set(values)].sort();
    return this.audit.logTenant(user, {
      action: AuditAction.UPDATE, entityType: 'ATTENDANCE',
      newValues: { event, employeeIds: unique(done.map(({ employeeId }) => employeeId)), days: unique(done.map(({ date }) => date)) },
    });
  }
}

const noCorrection = () => new NotFoundException('This correction was not found. Load the page again.');
const same = (items: Item[], problem: string): Answer[] => items.map(({ date }) => ({ date, problem }));
const dated = (date: string): HrChange => ({ field: 'date', from: null, to: date });
const earliest = (days: Date[]) => new Date(Math.min(...days.map((day) => day.getTime())));
const latest = (days: Date[]) => new Date(Math.max(...days.map((day) => day.getTime())));

const clockOf = async (db: Pick<Tx, 'tenantRegionalSettings' | '$queryRaw'>, companyId: string): Promise<Clock> => openClock(db, companyId, new Date(), await companyTimeZone(db, companyId));

/** The correction for a request. A time means the hour that the person asked for, also when the shift is another one by now. */
function asAsked(theirs: PersonDays | undefined, { date, checkIn, checkOut, reason }: Asked, clock: Clock): { answer: Answer; line?: Correction } {
  const day = formatDay(date);
  const typed = (time: Date | null) => clockTime(time, clock.timeZone)?.slice(-5);
  const { answers: [answer], lines } = correctDays(theirs, [day], { kind: 'TIMES', checkIn: typed(checkIn), checkOut: typed(checkOut) }, reason, clock);
  const line = lines.get(day);
  if (line?.kind !== 'TIMES') return { answer };
  const isAnother = (asked: Date | null, stored: Date | null) => asked !== null && asked.getTime() !== stored?.getTime();
  return isAnother(checkIn, line.checkIn) || isAnother(checkOut, line.checkOut) ? { answer: { date: day, problem: OTHER_HOURS } } : { answer, line };
}

function rejected({ date, checkIn, checkOut }: Asked, comment: string, { timeZone }: Clock): DecidedItem {
  const asked = [['askedCheckIn', checkIn], ['askedCheckOut', checkOut]] as const;
  const changes = asked.flatMap(([field, time]): HrChange[] => (time ? [{ field, from: null, to: clockTime(time, timeZone) }] : []));
  return { answer: { date: formatDay(date) }, entry: { action: 'REQUEST_REJECTED', changes: [dated(formatDay(date)), ...changes], reason: comment } };
}

/** What belongs together: either times or a result. */
function changeOf({ kind, checkIn, checkOut, first, second }: ChangeDto): Change {
  if (kind === 'RESULT') {
    if (checkIn !== undefined || checkOut !== undefined) throw refused(checkIn === undefined ? 'checkOut' : 'checkIn', 'Leave the times out when you set the result.');
    if (!first && !second) throw refused('first', 'Choose a result for the day.');
    return { kind, first, second };
  }
  if (first || second) throw refused(first ? 'first' : 'second', 'Leave the result out when you type a time.');
  if (checkIn === undefined && checkOut === undefined) throw refused('checkIn', 'Enter a check-in, a check-out or both.');
  return { kind, checkIn, checkOut };
}

function rowOf(line: Correction) {
  const { id, reason, basis, at } = line;
  const content = line.kind === 'TIMES' ? { kind: line.kind, checkIn: line.checkIn, checkOut: line.checkOut } : { kind: line.kind, first: line.first, second: line.second };
  return { id, reason, basis: basis as Prisma.InputJsonObject, correctedAt: at, ...content };
}

function resultsOf(items: Item[], people: Map<string, { name: string }>, answers: Map<Item, Answer>): Results {
  const results = items.map((item): Result => {
    const { date, problem, before, after, seen } = answers.get(item)!;
    return { employeeId: item.employeeId, name: people.get(item.employeeId)?.name ?? '', date, ok: !problem, problem: problem ?? null, before: before ? monthDay(before) : null, after: after ? monthDay(after) : null, ...(seen && { seen }) };
  });
  return { done: results.filter(({ ok }) => ok).length, results };
}
