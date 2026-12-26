import type { Prisma } from '@prisma/client';
import { entriesOf } from './balance';
import type { LeaveFacts, LeaveStaff } from './leave.loader';

/**
 * Writes down the days that are due by the rules. Every balance counts them already, so this changes no number: it settles
 * what somebody was given, whatever changes later.
 */
type Facts = Pick<LeaveFacts, 'types' | 'start' | 'today'> & { people: readonly LeaveStaff[] };

export const dueCredits = ({ people, types, start, today }: Facts) =>
  people.flatMap((person) => types.flatMap((type) => entriesOf(person, type, start, today))
    .flatMap(({ id, typeId, kind, key, day, days }) => (id ? [] : [{ employeeId: person.id, typeId, kind, key, day, days }])));

/** In a transaction that has locked these people with lockLeave, and read the facts after that. */
export async function writeDueCredits(tx: Pick<Prisma.TransactionClient, 'hrLeaveLine'>, companyId: string, facts: Facts, now: Date): Promise<number> {
  const due = dueCredits(facts);
  if (!due.length) return 0;
  const { count } = await tx.hrLeaveLine.createMany({ data: due.map((credit) => ({ ...credit, companyId, enteredAt: now })), skipDuplicates: true });
  return count;
}
