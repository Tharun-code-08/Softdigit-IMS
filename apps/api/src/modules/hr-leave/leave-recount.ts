import type { Prisma } from '@prisma/client';
import { firstOpenDay } from '../hr-setup/refusals';
import { rosterDays } from '../hr-setup/roster-day';
import { loadRoster } from '../hr-setup/roster.loader';
import { formatDay } from '../payroll/pay-lines';
import { countHalves } from './leave-halves';
import { hasBalance } from './leave-rules';
import { settle } from './leave-settle';
import { byPerson, saveSettled, tellRecounted, type Change, type Writer } from './leave-writes';
import { loadHalves, loadLeavePeople, loadLeaves, readLeaveFacts, spanOf, touching, type StoredLeave } from './leave.loader';

type Tx = Prisma.TransactionClient;

/** `to`: null when there is no end. */
export type Days = { from: Date; to: Date | null };
export type Recount = {
  companyId: string;
  /** Without them: everybody. Whoever calls has locked them, with lockPeople or lockLeave. */
  employeeIds?: string[];
  days: Days[] | 'ALL';
  /** Whose name stands in the history. For the server a function, which is asked only when something changed. */
  by: string | (() => Promise<string | null>);
};

/**
 * Counts the leave on some days again, in the transaction that changed what these days are: every change to the roster, to a
 * holiday, or to when and where somebody works. A leave without any day left stays recorded, and gets its days back when
 * the change is taken back.
 */
export async function recountLeave(tx: Tx, { companyId, employeeIds, days, by }: Recount): Promise<void> {
  if (employeeIds && !employeeIds.length) return;
  const leaves = await loadLeaves(tx, companyId, {
    ...(days !== 'ALL' && { OR: days.map(touching) }),
    request: { status: 'APPROVED', ...(employeeIds && { employeeId: { in: employeeIds } }) },
  });
  await countAgain(tx, companyId, leaves, leaves.map(({ employeeId }) => employeeId), by);
}

/** Once somebody has more days than before: unpaid halves become paid, the earliest first. No day is counted again. */
export async function payWhatFits(tx: Tx, { companyId, employeeIds, by }: Omit<Recount, 'days'>): Promise<void> {
  if (employeeIds && !employeeIds.length) return;
  const { types, today } = await readLeaveFacts(tx, companyId);
  const unpaid = await tx.hrLeaveDay.findMany({
    where: {
      companyId, paid: false, date: { gte: firstOpenDay(today) }, typeId: { in: types.filter(({ kind }) => hasBalance(kind)).map(({ id }) => id) },
      ...(employeeIds && { employeeId: { in: employeeIds } }),
    },
    distinct: ['employeeId'], select: { employeeId: true },
  });
  await countAgain(tx, companyId, [], unpaid.map(({ employeeId }) => employeeId), by);
}

async function countAgain(tx: Tx, companyId: string, leaves: readonly StoredLeave[], ids: string[], by: Recount['by']): Promise<void> {
  const employeeIds = [...new Set(ids)];
  if (!employeeIds.length) return;
  const facts = await readLeaveFacts(tx, companyId);
  const types = new Map(facts.types.map((type) => [type.id, type]));
  const people = await loadLeavePeople(tx, companyId, employeeIds);
  const halvesOf = byPerson(await loadHalves(tx, companyId, employeeIds, leaves.map(({ requestId }) => requestId)));
  const leavesOf = byPerson(leaves);
  const span = spanOf(leaves);
  const roster = span && (await loadRoster(tx, companyId, employeeIds, span.from, span.to));
  const payFrom = formatDay(firstOpenDay(facts.today));

  const changes = people.flatMap((person): Change[] => {
    const stored = halvesOf.get(person.id) ?? [];
    const counted = new Map((leavesOf.get(person.id) ?? []).map((leave) => {
      const { halves } = countHalves(leave, rosterDays(roster!.people.get(person.id)!, roster!.holidays, leave.from, leave.to));
      return [leave.requestId, { typeId: leave.typeId, halves }];
    }));
    const settled = settle(person, types, facts.start, { stored, counted, payFrom });
    return settled.gone.length || settled.added.length || settled.nowPaid.length ? [{ person, stored, settled }] : [];
  });
  if (!changes.length) return;
  const isServer = typeof by !== 'string';
  const writer: Writer = { companyId, facts, now: new Date(), enteredById: isServer ? null : by };
  await saveSettled(tx, writer, changes);
  await tellRecounted(tx, writer, changes, isServer ? await by() : by);
}
