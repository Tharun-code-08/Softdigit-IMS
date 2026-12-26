import type { HrLeaveRequest, HrRequest, Prisma } from '@prisma/client';
import { loadPeople } from '../attendance/attendance.loader';
import { clockTime } from '../attendance/day-changes';
import { shiftSpan, workDays, workSpan, type DayLeave, type WorkDay } from '../attendance/punch-days';
import { rosterDays } from '../hr-setup/roster-day';
import { loadRoster } from '../hr-setup/roster.loader';
import { formatDay } from '../payroll/pay-lines';
import { groupBy } from '../payroll/run-staff';
import { leaveCount, type LeaveCount } from './leave-count';
import { countHalves, type LeaveAsk } from './leave-halves';
import { isTooMuch, whatTheyTake, type Takes } from './leave-plan';
import { countsOf, type Counted, type StepBefore } from './leave-writes';
import { leaveOf, loadLeavePeople, type LeaveFacts } from './leave.loader';
import type { DeciderView } from './request-people';

type Tx = Prisma.TransactionClient;
type Row = Pick<HrRequest, 'id' | 'employeeId' | 'status'> & { leave: HrLeaveRequest | null };

/** What a request for leave takes, as the app shows it. */
export type AskCount = LeaveCount & {
  /** Of half a day: from when to when the person works on it, by the clocks of the company. Null for whole days, and without a shift. */
  work: { from: string; to: string } | null;
  /** False: the company refuses it, because the balance does not cover it. */
  enough: boolean;
  /** Who decides, or has it. Null: nobody has to, or it is decided. */
  decides: DeciderView | null;
};

const wantedOf = ({ id: requestId, employeeId, leave }: Row) => ({ requestId, employeeId, typeId: leave!.typeId, ask: leaveOf(leave!, employeeId) });

/** What one that is over took or asked for: the last thing that was written down about its days. */
export async function lastCounts(db: Pick<Tx, 'hrRequestStep'>, requestIds: string[]): Promise<Map<string, Counted>> {
  if (!requestIds.length) return new Map();
  const steps = await db.hrRequestStep.findMany({ where: { requestId: { in: requestIds } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { requestId: true, before: true } });
  return new Map(steps.flatMap(({ requestId, before }) => (before ? [[requestId, before as StepBefore] as const] : [])));
}

/** How many days each leave takes: what counts, what it would take now while it waits, and what it took or asked for once it is over. */
export async function daysOfLeave(db: Tx, companyId: string, factsOf: () => Promise<LeaveFacts>, requests: Row[]): Promise<{ days: Map<string, Counted>; takes: Map<string, Takes> }> {
  const waiting = requests.filter(({ status }) => status === 'WAITING');
  const [counts, over, takes] = await Promise.all([
    countsOf(db, requests.filter(({ status }) => status === 'APPROVED').map(({ id }) => id)),
    lastCounts(db, requests.filter(({ status }) => status === 'REJECTED' || status === 'CANCELLED').map(({ id }) => id)),
    waiting.length ? factsOf().then((facts) => whatTheyTake(db, companyId, facts, waiting.map(wantedOf))) : new Map<string, Takes>(),
  ]);
  return { takes, days: new Map(requests.map(({ id }) => [id, takes.get(id)?.count ?? counts.get(id) ?? over.get(id) ?? { days: 0, unpaidDays: 0 }])) };
}

/** The same with the balance, for one or more requests of one person. */
export async function askCounts(db: Tx, { companyId, facts, timeZone }: { companyId: string; facts: LeaveFacts; timeZone: string }, employeeId: string, requests: Row[], decidesOf: (id: string) => DeciderView | null): Promise<Map<string, AskCount>> {
  if (!requests.length) return new Map();
  const times = requests.flatMap(({ leave }) => [leave!.firstDay.getTime(), leave!.lastDay.getTime()]);
  const [first, last] = [new Date(Math.min(...times)), new Date(Math.max(...times))];
  const isOpen = ({ status }: Row) => status === 'WAITING' || status === 'APPROVED';
  const [{ days, takes }, [person], halves, roster, workOf] = await Promise.all([
    daysOfLeave(db, companyId, async () => facts, requests), loadLeavePeople(db, companyId, [employeeId]),
    db.hrLeaveDay.findMany({ where: { companyId, employeeId, requestId: { in: requests.map(({ id }) => id) } }, select: { requestId: true, date: true, half: true, paid: true } }),
    loadRoster(db, companyId, [employeeId], first, last), workOnHalves(db, companyId, employeeId, timeZone, requests.filter(isOpen).map(({ leave }) => leaveOf(leave!, employeeId))),
  ]);
  const halvesOf = groupBy(halves, ({ requestId }) => requestId);
  return new Map(requests.map((request) => {
    const { id, status, leave } = request;
    const ask = leaveOf(leave!, employeeId);
    const now = takes.get(id);
    const view: Pick<AskCount, 'work' | 'enough' | 'decides'> = { work: isOpen(request) ? workOf(ask) : null, enough: !now || leave!.notEnough !== 'REFUSE' || !isTooMuch(now), decides: decidesOf(id) };
    if (now) return [id, { ...now.count, ...view }];
    if (status !== 'APPROVED') return [id, { days: days.get(id)!.days, unpaidDays: days.get(id)!.unpaidDays, balance: null, nextYear: null, notCounted: [], ...view }];
    const type = facts.types.find((one) => one.id === leave!.typeId)!;
    const without = { ...person, lines: person.lines.filter((line) => line.requestId !== id) };
    const added = (halvesOf.get(id) ?? []).map(({ date, half, paid }) => ({ date: formatDay(date), half, paid }));
    const { notCounted } = countHalves(ask, rosterDays(roster.people.get(employeeId)!, roster.holidays, ask.from, ask.to));
    return [id, { ...leaveCount(without, type, facts.start, { from: ask.from, added, notCounted }, facts.today), ...view }];
  }));
}

/** For leave of half a day: when the person works on the other half. */
export async function workOnHalves(db: Tx, companyId: string, employeeId: string, timeZone: string, asks: Pick<LeaveAsk, 'from' | 'part'>[]): Promise<(ask: Pick<LeaveAsk, 'from' | 'part'>) => AskCount['work']> {
  const days = asks.filter(({ part }) => part !== 'WHOLE').map(({ from }) => from.getTime());
  if (!days.length) return () => null;
  const [first, last] = [new Date(Math.min(...days)), new Date(Math.max(...days))];
  const facts = (await loadPeople(db, companyId, [employeeId], first, last)).get(employeeId);
  const byDate = new Map((facts ? workDays(facts, first, last) : []).map((day) => [day.date, day]));
  return ({ from, part }) => {
    const day = part === 'WHOLE' ? undefined : byDate.get(formatDay(from));
    return day ? restOf(day, part === 'FIRST', timeZone) : null;
  };
}

/** Whose leave it is does not matter for the times. */
const SOME: DayLeave = { requestId: '', type: { id: '', name: '', shortName: '' }, paid: true };
function restOf(day: WorkDay, isFirst: boolean, timeZone: string): AskCount['work'] {
  const work = workSpan(shiftSpan(day, timeZone), isFirst ? { first: SOME, second: null } : { first: null, second: SOME });
  const clock = (time: number) => clockTime(new Date(time), timeZone)!.slice(-5);
  return work && { from: clock(work.from), to: clock(work.to) };
}
