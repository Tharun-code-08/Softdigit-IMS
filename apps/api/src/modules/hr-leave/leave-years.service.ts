import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { isOwnRecord } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange } from '../employees/hr-history';
import { loadLawValues, type LawRow } from '../hr-settings/law-values';
import { about, PATIENT } from '../hr-setup/hr-setup-changes';
import { assertOpen, monthsDone, monthStart } from '../hr-setup/month-lock';
import { rosterDays } from '../hr-setup/roster-day';
import { loadRoster } from '../hr-setup/roster.loader';
import { dayAfter, formatDay } from '../payroll/pay-lines';
import { sumOf } from './balance';
import { writeDueCredits } from './due-credits';
import { countHalves, type LeaveAsk } from './leave-halves';
import { payWhatFits } from './leave-recount';
import { cannotConfirm, notAsMany, notInTheYear, noSuchYear, ownRecord, whyNotConfirmText, yearHasChanged, type WhyNotConfirm } from './leave-refusals';
import { leastOf } from './leave-rules';
import { leaveYearOf, leaveYears, type LeaveYear } from './leave-year';
import type { ConfirmLeaveYearDto, EndingDto, LeaveYearDto, LeaveYearPageDto, LeaveYearsDto, ListLeaveYearDto } from './leave-years.dto';
import { leaveFactsOf, leaveOf, loadLeavePeople, lockLeave, readLeaveFacts, type LeaveFacts, type LeaveStaff, type StoredType } from './leave.loader';
import { lastCounts } from './request-counts';
import { endingLines, endingsOf, isOpen, leastCarried, type Ending } from './year-end';

type Tx = Prisma.TransactionClient;
type Line = { person: LeaveStaff; type: StoredType; ending: Ending };
type Yes = { year: number; confirmedAt: Date; confirmedBy: { name: string } | null };
/** Everything about the ends of the leave years. */
type Known = { facts: LeaveFacts; people: LeaveStaff[]; yeses: Yes[] } & Awaited<ReturnType<typeof monthsDone>>;

type Roster = Awaited<ReturnType<typeof loadRoster>>;

const PAGE = 100;
const ROWS_AT_ONCE = 1000;

/**
 * The end of a leave year. What is left comes over into the next one up to the limit of its type, and the rest lapses. The balances
 * count that from the first day of the new year on, so nobody waits for the yes of HR: it settles the numbers.
 */
@Injectable()
export class LeaveYearsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(user: RequestUser): Promise<LeaveYearsDto> {
    const companyId = requireCompanyId(user);
    const known = await this.known(this.prisma, companyId, await leaveFactsOf(this.prisma, companyId));
    const { start, today } = known.facts;
    return { years: yearsOver(known.facts).map((year) => yearOf(known, year)).reverse(), nextEnd: formatDay(leaveYearOf(today < start.from ? start.from : today, start.yearStart).to) };
  }

  async ofYear(user: RequestUser, asked: number, { typeId, cursor = 0 }: ListLeaveYearDto): Promise<LeaveYearPageDto> {
    const companyId = requireCompanyId(user);
    const known = await this.known(this.prisma, companyId, await leaveFactsOf(this.prisma, companyId));
    const year = theYear(known.facts, asked);
    const lines = linesOf(known, year);
    const shown = typeId ? lines.filter(({ type }) => type.id === typeId) : lines;
    const page = shown.slice(cursor, cursor + PAGE);
    const [law, rejected] = await Promise.all([loadLawValues(this.prisma), this.rejectedDays(companyId, page, year)]);
    const types = new Map(lines.map(({ type: { id, name, kind } }) => [id, { id, name, kind }]));
    return {
      ...yearOf(known, year), checked: checkedOf(lines), types: [...types.values()],
      lines: page.map((line): EndingDto => {
        const { person: { id: employeeId, name, employeeCode }, type, ending } = line;
        const least = leastFor(line, known.facts, law, year);
        return {
          person: { employeeId, name, employeeCode }, type: { id: type.id, name: type.name, kind: type.kind }, left: ending.left, carriedOver: ending.carriedOver, lapses: ending.lapses,
          least, canChange: least < ending.left && !isOwnRecord(user, line.person), isOpen: isOpen(ending), rejectedDays: type.kind === 'EARNED' ? (rejected.get(`${employeeId} ${type.id}`) ?? 0) : 0,
        };
      }),
      nextCursor: shown.length > cursor + PAGE ? cursor + PAGE : null,
    };
  }

  /** For everybody at once: all of it or nothing. Sent twice with the same key it writes once. */
  async confirm(user: RequestUser, asked: number, { key, checked, changes }: ConfirmLeaveYearDto): Promise<LeaveYearDto> {
    const companyId = requireCompanyId(user);
    const done = await this.prisma.$transaction(async (tx) => {
      const everybody = await tx.employee.findMany({ where: { companyId }, select: { id: true } });
      await lockLeave(tx, companyId, everybody.map(({ id }) => id));
      if (await tx.hrLeaveYear.findUnique({ where: { companyId_key: { companyId, key } }, select: { id: true } })) return null;
      const known = await this.known(tx, companyId, await readLeaveFacts(tx, companyId));
      const year = theYear(known.facts, asked);
      const lines = linesOf(known, year);
      if (checkedOf(lines) !== checked) throw yearHasChanged();
      const why = whyNot(known, year);
      const stops = why === 'ALREADY_CONFIRMED' && changes.length ? whyItWaits(known, year) : why;
      if (stops) throw cannotConfirm(stops, year.to, known.closes);
      const others = chosen(user, known, lines, changes, await loadLawValues(tx), year);
      // The numbers that are there already, sent once more because the first answer was lost.
      if (why && !others.size) return null;
      // Another number changes the balance from the first day of the new year on, like days added by hand.
      const newYear = dayAfter(year.to);
      await assertOpen(tx, companyId, [...new Set([...others.values()].map(({ person }) => person.id))], [{ from: newYear, to: newYear }]);

      const now = new Date();
      const nr = 1 + (await tx.hrLeaveYear.count({ where: { companyId, year: asked } }));
      // What the numbers rest on is written first, so that nothing takes it back. Without a joining day nobody knows which days are theirs.
      await writeDueCredits(tx, companyId, { ...known.facts, today: year.to, people: known.people.filter(({ joiningDate }) => joiningDate) }, now);
      const rows = lines.flatMap(({ person, type, ending }) => {
        const other = others.get(`${person.id} ${type.id}`);
        return endingLines(ending, other?.carriedOver ?? ending.carriedOver, year).map(({ part, ...line }) => ({
          ...line, companyId, employeeId: person.id, typeId: type.id, key: `YEAR_END:${asked}:${nr}:${part}`, reason: other?.reason ?? null, enteredById: user.id, enteredAt: now,
        }));
      });
      for (let first = 0; first < rows.length; first += ROWS_AT_ONCE) await tx.hrLeaveLine.createMany({ data: rows.slice(first, first + ROWS_AT_ONCE) });
      const people = new Set(rows.map(({ employeeId }) => employeeId)).size;
      await tx.hrLeaveYear.create({ data: { companyId, year: asked, nr, key, people, confirmedAt: now, confirmedById: user.id } });

      const ofYear = { field: 'leaveYear', from: null, to: String(asked) };
      await recordHrChange(tx, user, { action: 'LEAVE_YEAR_CONFIRMED', changes: [ofYear, { field: 'people', from: null, to: String(people) }] });
      for (const { person, type, ending, carriedOver, reason } of others.values()) {
        await recordHrChange(tx, user, { action: 'LEAVE_YEAR_CONFIRMED', employeeId: person.id, reason, changes: [about('leaveType', type.name), ofYear, { field: 'carriedOver', from: String(ending.carriedOver), to: String(carriedOver) }] });
      }
      // More came over than was counted so far, and that can pay for leave without pay.
      const more = [...others.values()].filter(({ carriedOver, ending }) => carriedOver > ending.carriedOver).map(({ person }) => person.id);
      if (more.length) await payWhatFits(tx, { companyId, employeeIds: [...new Set(more)], by: user.id });
      return { people, changed: others.size };
    }, PATIENT);
    if (done) await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_LEAVE_YEAR', newValues: { event: 'LEAVE_YEAR_CONFIRMED', year: asked, ...done } });
    const known = await this.known(this.prisma, companyId, await leaveFactsOf(this.prisma, companyId));
    return yearOf(known, theYear(known.facts, asked));
  }

  private async known(db: Tx | PrismaService, companyId: string, facts: LeaveFacts): Promise<Known> {
    const people = await loadLeavePeople(db, companyId);
    const yeses = await db.hrLeaveYear.findMany({ where: { companyId }, orderBy: { nr: 'asc' }, select: { year: true, confirmedAt: true, confirmedBy: { select: { name: true } } } });
    return { facts, people: people.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), yeses, ...(await monthsDone(db, companyId, facts.today)) };
  }

  /** By the person and the type: the days that lie in the year. */
  private async rejectedDays(companyId: string, lines: Line[], { from, to }: LeaveYear): Promise<Map<string, number>> {
    const earned = lines.filter(({ type }) => type.kind === 'EARNED');
    if (!earned.length) return new Map();
    const leaves = await this.prisma.hrLeaveRequest.findMany({
      where: { companyId, typeId: { in: [...new Set(earned.map(({ type }) => type.id))] }, firstDay: { lte: to }, lastDay: { gte: from }, request: { status: 'REJECTED', employeeId: { in: earned.map(({ person }) => person.id) } } },
      include: { request: { select: { employeeId: true } } },
    });
    // A request keeps only the sum of its days, so what lies in the year is counted by the roster where it is not all of them.
    const isInside = ({ firstDay, lastDay }: { firstDay: Date; lastDay: Date }) => firstDay >= from && lastDay <= to;
    const across = leaves.filter((leave) => !isInside(leave)).map(({ request: { employeeId } }) => employeeId);
    const [counts, roster] = await Promise.all([
      lastCounts(this.prisma, leaves.filter(isInside).map(({ requestId }) => requestId)), across.length ? loadRoster(this.prisma, companyId, [...new Set(across)], from, to) : null,
    ]);
    const days = new Map<string, number>();
    for (const { request: { employeeId }, ...leave } of leaves) {
      const whose = `${employeeId} ${leave.typeId}`;
      const own = isInside(leave) ? (counts.get(leave.requestId)?.days ?? 0) : daysWithin(leaveOf(leave, employeeId), roster!, employeeId, { from, to });
      days.set(whose, sumOf([days.get(whose) ?? 0, own]));
    }
    return days;
  }
}

/** How many days of a leave count between two days. */
function daysWithin(ask: LeaveAsk, { people, holidays }: Roster, employeeId: string, { from, to }: Pick<LeaveYear, 'from' | 'to'>): number {
  const part = { ...ask, from: ask.from < from ? from : ask.from, to: ask.to > to ? to : ask.to };
  return countHalves(part, rosterDays(people.get(employeeId)!, holidays, part.from, part.to)).halves.length / 2;
}

/** Oldest first. */
function yearsOver({ start, today }: LeaveFacts): LeaveYear[] {
  return today < start.from ? [] : leaveYears(start.from, today, start.yearStart).filter(({ to }) => to < today);
}
function theYear(facts: LeaveFacts, asked: number): LeaveYear {
  const year = yearsOver(facts).find((one) => one.year === asked);
  if (!year) throw noSuchYear();
  return year;
}

const linesOf = ({ people, facts: { types, start } }: Known, year: LeaveYear): Line[] => {
  const typeOf = new Map(types.map((type) => [type.id, type]));
  return people.flatMap((person) => endingsOf(person, types, start, year).map((ending) => ({ person, type: typeOf.get(ending.typeId)!, ending })));
};

/** The same text for the same numbers of the same people. */
const checkedOf = (lines: Line[]): string =>
  createHash('sha256').update(JSON.stringify(lines.map(({ person, type, ending: { left, carriedOver, before } }) => [person.id, type.id, left, carriedOver, before.carriedOver, before.lapses]))).digest('hex');

const yesOf = ({ yeses }: Known, { year }: LeaveYear): Yes | undefined => yeses.filter((one) => one.year === year).at(-1);
const openIn = (known: Known, year: LeaveYear): number => linesOf(known, year).filter(({ ending }) => isOpen(ending)).length;

const waits = (known: Known, year: LeaveYear) => !yesOf(known, year) || openIn(known, year) > 0;
const whyNot = (known: Known, year: LeaveYear): WhyNotConfirm | null => (waits(known, year) ? whyItWaits(known, year) : 'ALREADY_CONFIRMED');
/** What has to happen before its numbers can be written, also when they were confirmed before. */
function whyItWaits(known: Known, year: LeaveYear): 'MONTH_OPEN' | 'EARLIER_YEAR' | null {
  if (!known.isDone(monthStart(year.to))) return 'MONTH_OPEN';
  return yearsOver(known.facts).some((one) => one.to < year.from && waits(known, one)) ? 'EARLIER_YEAR' : null;
}

function yearOf(known: Known, year: LeaveYear): LeaveYearDto {
  const [yes, why] = [yesOf(known, year), whyNot(known, year)];
  return {
    year: year.year, from: formatDay(year.from), to: formatDay(year.to), confirmedAt: yes?.confirmedAt.toISOString() ?? null, confirmedBy: yes?.confirmedBy?.name ?? null,
    open: openIn(known, year), whyNot: why && { code: why, text: whyNotConfirmText(why, year.to, known.closes) },
  };
}

const leastFor = ({ person, type, ending }: Line, { start }: LeaveFacts, law: readonly LawRow[], year: LeaveYear): number =>
  leastCarried(person, type, start, year, ending, leastOf(law, type.kind, year.to)?.carryOver ?? 0);

type Chosen = Line & { carriedOver: number; reason: string };
/** Where HR wants another number, by the person and the type. */
function chosen(user: RequestUser, { facts, people }: Known, lines: Line[], changes: ConfirmLeaveYearDto['changes'], law: readonly LawRow[], year: LeaveYear): Map<string, Chosen> {
  const byId = new Map(lines.map((line) => [`${line.person.id} ${line.type.id}`, line]));
  const others = changes.map(({ employeeId, typeId, carriedOver, reason }): [string, Chosen] => {
    const whose = `${employeeId} ${typeId}`;
    const line = byId.get(whose);
    const whom = { employeeId, typeId, person: people.find(({ id }) => id === employeeId)?.name ?? 'This person', type: facts.types.find(({ id }) => id === typeId)?.name ?? 'this type' };
    if (!line) throw notInTheYear(whom);
    if (isOwnRecord(user, line.person)) throw ownRecord();
    const least = leastFor(line, facts, law, year);
    if (carriedOver < least || carriedOver > line.ending.left) throw notAsMany(whom, least, line.ending.left);
    return [whose, { ...line, carriedOver, reason }];
  });
  return new Map(others.filter(([, { carriedOver, ending }]) => carriedOver !== ending.carriedOver));
}
