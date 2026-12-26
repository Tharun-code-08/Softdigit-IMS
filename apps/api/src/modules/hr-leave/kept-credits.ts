import type { Prisma } from '@prisma/client';
import { companyToday } from '../../common/utils/tenant-today';
import { entriesOf, lowestFrom } from './balance';
import { writeDueCredits } from './due-credits';
import type { TypeFacts } from './leave-rules';
import { leaveStartOf, loadLeavePeople, readTypes, type LeaveStaff, type StoredType } from './leave.loader';

type Tx = Prisma.TransactionClient;
type Before = { people: LeaveStaff[]; types: StoredType[] };

/**
 * Leave can be paid from days that are still to come and not written yet. When other rules or another joining day would give
 * fewer of them, that leave would stay paid and the balance fall below zero, without a word. So the days it rests on are written
 * first, as they were due: people keep what their leave was promised. In a transaction with the lock "leave".
 *
 * `after`: a person and a type as they are from now on. `sameWay`: days are given in the same way as before. Otherwise a year that is
 * written as a whole would come once more by the month, so nothing is written. Answers with the names of those whose balance would
 * fall below zero all the same.
 */
export async function keepWhatLeaveRestsOn(tx: Tx, companyId: string, { people, types }: Before, after: (person: LeaveStaff, type: StoredType) => [LeaveStaff, TypeFacts], { sameWay = true } = {}): Promise<string[]> {
  const today = await companyToday(tx, companyId);
  const start = await leaveStartOf(tx, companyId, today);
  if (!start) return [];
  const without: string[] = [];
  for (const person of people) {
    for (const type of types) {
      const ahead = person.lines.filter(({ typeId, kind, day }) => typeId === type.id && kind === 'TAKEN' && day > today).map(({ day }) => day.getTime());
      if (!ahead.length) continue;
      const last = new Date(Math.max(...ahead));
      const lowest = (who: LeaveStaff, of: TypeFacts) => lowestFrom(entriesOf(who, of, start, last), of, start, today, last);
      const least = Math.min(0, lowest(person, type));
      const [they, rules] = after(person, type);
      if (lowest(they, rules) >= least) continue;
      const due = sameWay ? entriesOf(person, type, start, last).filter(({ id }) => !id) : [];
      const kept = { ...they, lines: [...they.lines, ...due.map((credit) => ({ ...credit, id: `${credit.key}`, enteredAt: today }))] };
      if (due.length && lowest(kept, rules) >= least) await writeDueCredits(tx, companyId, { people: [person], types: [type], start, today: last }, new Date());
      else without.push(person.name);
    }
  }
  return without;
}

/** The people who have leave of a type ahead, for a change of its rules. */
export async function peopleWithLeaveAhead(tx: Tx, companyId: string, typeId: string): Promise<LeaveStaff[]> {
  const lines = await tx.hrLeaveLine.findMany({ where: { companyId, typeId, kind: 'TAKEN', day: { gt: await companyToday(tx, companyId) } }, distinct: ['employeeId'], select: { employeeId: true } });
  return lines.length ? loadLeavePeople(tx, companyId, lines.map(({ employeeId }) => employeeId)) : [];
}

/** With the new joining day or job stored, and leave counted again. `was`: what gave the days before. Nothing here can refuse what is true. */
export async function keepCreditsOf(tx: Tx, companyId: string, employeeId: string, was: Pick<LeaveStaff, 'joiningDate' | 'jobLines'>): Promise<void> {
  const [person] = await loadLeavePeople(tx, companyId, [employeeId]);
  if (person) await keepWhatLeaveRestsOn(tx, companyId, { people: [{ ...person, ...was }], types: await readTypes(tx, companyId) }, (_, type) => [person, type]);
}
