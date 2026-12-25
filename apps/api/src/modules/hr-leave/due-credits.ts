import type { Prisma } from '@prisma/client';
import { entriesOf } from './balance';
import type { LeaveFacts, LeaveStaff } from './leave.loader';

/** What is due by the rules and not written yet. */
export type CreditFacts = LeaveFacts & { people: readonly LeaveStaff[] };

const dueCredits = ({ people, types, start, today }: CreditFacts) =>
  people.flatMap((person) => types.flatMap((type) => entriesOf(person, type, start, today))
    .flatMap(({ id, typeId, kind, key, day, days }) => (id ? [] : [{ employeeId: person.id, typeId, kind, key, day, days }])));
export const whoGetsSomething = (facts: CreditFacts) => [...new Set(dueCredits(facts).map(({ employeeId }) => employeeId))];

/** In a transaction that has locked these people, and read the facts after that. */
export async function writeDueCredits(tx: Pick<Prisma.TransactionClient, 'hrLeaveLine'>, companyId: string, facts: CreditFacts, now: Date): Promise<number> {
  const due = dueCredits(facts);
  if (!due.length) return 0;
  const { count } = await tx.hrLeaveLine.createMany({ data: due.map((credit) => ({ ...credit, companyId, enteredAt: now })), skipDuplicates: true });
  return count;
}
