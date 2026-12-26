import type { HttpException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { firstOpenDay, refused } from '../hr-setup/refusals';
import { rosterDays, type RosterHoliday, type RosterPerson } from '../hr-setup/roster-day';
import { loadRoster } from '../hr-setup/roster.loader';
import { versionOn } from '../hr-setup/shift-times';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { permissionHalves } from '../hr-permission/permission.loader';
import { isFor } from './credits';
import { leaveCount, type LeaveCount } from './leave-count';
import { countHalves, sharedHalf, type LeaveAsk, type NotCounted } from './leave-halves';
import { nothingToCount, notEnoughLeave, type Words } from './leave-refusals';
import { hasBalance, type TypeFacts } from './leave-rules';
import { settle, type Settled, type StoredHalf } from './leave-settle';
import { loadLeavePeople, loadOpenLeave, loadStoredHalves, type LeaveFacts, type LeaveStaff, type OpenLeave } from './leave.loader';

type Tx = Prisma.TransactionClient;

/** What it takes to say what leave of these people would take, from the first to the last of the days that somebody asks for. */
export type Planning = {
  facts: LeaveFacts;
  people: ReadonlyMap<string, LeaveStaff>;
  roster: { people: Map<string, RosterPerson>; holidays: RosterHoliday[] };
  /** Leave and permission that nobody can have twice. */
  others: ReadonlyMap<string, Other[]>;
  stored: ReadonlyMap<string, StoredHalf[]>;
};

export type Other = Omit<OpenLeave, 'typeId'> & { isPermission?: true };
/** What these people have approved or asked for from the first to the last day, also permission, by the halves it touches. */
export async function loadOthers(db: Tx, companyId: string, employeeIds: string[], from: Date, to: Date): Promise<Other[]> {
  const [leave, permissions] = await Promise.all([
    loadOpenLeave(db, companyId, { firstDay: { lte: to }, lastDay: { gte: from }, request: { employeeId: { in: employeeIds } } }), permissionHalves(db, companyId, employeeIds, from, to),
  ]);
  return [...leave, ...permissions.map(({ date, ...one }): Other => ({ ...one, from: date, to: date, takenOut: [], isPermission: true }))];
}

export async function loadPlanning(db: Tx, companyId: string, facts: LeaveFacts, employeeIds: string[], { from, to }: Pick<LeaveAsk, 'from' | 'to'>): Promise<Planning> {
  const [people, roster, others, stored] = await Promise.all([
    loadLeavePeople(db, companyId, employeeIds), loadRoster(db, companyId, employeeIds, from, to),
    loadOthers(db, companyId, employeeIds, from, to), loadStoredHalves(db, companyId, employeeIds, []),
  ]);
  return { facts, people: new Map(people.map((person) => [person.id, person])), roster, others: groupBy(others, ({ employeeId }) => employeeId), stored };
}

/** One leave that is not there yet, or that waits. */
export type Wanted = { requestId: string; typeId: string; ask: LeaveAsk };
/** What it would take if it were approved now. */
export type Takes = { type: TypeFacts; settled: Settled; count: LeaveCount; notCounted: NotCounted[]; notWorking: string | null };

/** `isOwn`: HR records it for themself, and changes nothing about their own days until today, also not what is paid. */
export function whatItTakes({ facts: { types, start, today }, roster, stored }: Planning, person: LeaveStaff, { requestId, typeId, ask }: Wanted, { isOwn = false } = {}): Takes {
  const type = types.find(({ id }) => id === typeId)!;
  const { halves, notCounted, notWorking } = countHalves(ask, rosterDays(roster.people.get(person.id)!, roster.holidays, ask.from, ask.to));
  const settled = settle(person, new Map(types.map((one) => [one.id, one])), start, {
    stored: stored.get(person.id) ?? [], counted: new Map([[requestId, { typeId, halves }]]), payFrom: formatDay(isOwn ? dayAfter(today) : firstOpenDay(today)),
  });
  return { type, settled, notCounted, notWorking, count: leaveCount(person, type, start, { from: ask.from, added: settled.added, notCounted }, today) };
}

/** Why the person cannot have it, whatever the balance says. Null: they can. */
export function whyNotPossible({ others }: Planning, person: LeaveStaff, { requestId, ask }: Wanted, { type, count, notWorking }: Takes, words: Words): HttpException | null {
  if (!isFor(person, type, ask.from)) return notWorking === formatDay(ask.from) ? words.notWorkingThen(ask.from) : words.typeNotTheirs();
  if (notWorking) return words.notWorkingThen(parseDay(notWorking));
  const theirs = (others.get(person.id) ?? []).filter((other) => other.requestId !== requestId);
  const shared = sharedHalf(ask, theirs);
  if (shared) return words.overlaps(parseDay(shared.date), shared, theirs.find((other) => other.requestId === shared.requestId)!);
  return count.days ? null : nothingToCount();
}

/** Where the company refuses leave that the balance does not cover. Never for leave without pay. */
export const isTooMuch = ({ type, count }: Pick<Takes, 'type' | 'count'>): boolean => hasBalance(type.kind) && count.unpaidDays > 0;
export const tooMuch = ({ count: { days, unpaidDays } }: Pick<Takes, 'count'>): HttpException => notEnoughLeave(days - unpaidDays, days);

export function assertPart({ from, to, part }: LeaveAsk, type: TypeFacts): void {
  if (part === 'WHOLE') return;
  if (from.getTime() !== to.getTime()) throw refused('part', 'Half a day is possible for a single day only.');
  if (!versionOn(type.versions, from)?.halfDays) throw refused('part', `${type.name} has no half days.`);
}

/** What requests that wait would take now, each by itself, by its id. */
export async function whatTheyTake(db: Tx, companyId: string, facts: LeaveFacts, requests: readonly (Wanted & { employeeId: string })[]): Promise<Map<string, Takes>> {
  if (!requests.length) return new Map();
  const days = requests.flatMap(({ ask: { from, to } }) => [from.getTime(), to.getTime()]);
  const planning = await loadPlanning(db, companyId, facts, [...new Set(requests.map(({ employeeId }) => employeeId))], { from: new Date(Math.min(...days)), to: new Date(Math.max(...days)) });
  return new Map(requests.flatMap((request) => {
    const person = planning.people.get(request.employeeId);
    return person ? [[request.requestId, whatItTakes(planning, person, request)] as const] : [];
  }));
}
