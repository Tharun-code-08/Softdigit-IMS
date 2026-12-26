import type { Prisma } from '@prisma/client';
import { companyToday } from '../../common/utils/tenant-today';
import { formatDay } from '../payroll/pay-lines';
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
 * `after`: a person and a type as they are from now on.
 */
export async function keepWhatLeaveRestsOn(tx: Tx, companyId: string, { people, types }: Before, after: (person: LeaveStaff, type: StoredType) => [LeaveStaff, TypeFacts]): Promise<void> {
  const today = await companyToday(tx, companyId);
  const start = await leaveStartOf(tx, companyId, today);
  if (!start) return;
  for (const person of people) {
    for (const type of types) {
      const ahead = person.lines.filter(({ typeId, kind, day }) => typeId === type.id && kind === 'TAKEN' && day > today).map(({ day }) => day.getTime());
      if (!ahead.length) continue;
      const last = new Date(Math.max(...ahead));
      const lowest = (who: LeaveStaff, of: TypeFacts) => lowestFrom(entriesOf(who, of, start, last), of, start, today, last);
      const now = lowest(...after(person, type));
      if (now < 0 && now < lowest(person, type)) await writeDueCredits(tx, companyId, { people: [person], types: [type], start, today: last }, new Date());
    }
  }
}

/** The people who have leave of a type ahead, for a change of its rules. */
export async function peopleWithLeaveAhead(tx: Tx, companyId: string, typeId: string): Promise<LeaveStaff[]> {
  const lines = await tx.hrLeaveLine.findMany({ where: { companyId, typeId, kind: 'TAKEN', day: { gt: await companyToday(tx, companyId) } }, distinct: ['employeeId'], select: { employeeId: true } });
  return lines.length ? loadLeavePeople(tx, companyId, lines.map(({ employeeId }) => employeeId)) : [];
}

/** With the new joining day stored, and leave counted again. `was`: the one before. */
export async function keepCreditsOfJoiningDay(tx: Tx, companyId: string, employeeId: string, was: Date | null): Promise<void> {
  const [person] = await loadLeavePeople(tx, companyId, [employeeId]);
  if (!person || (person.joiningDate && was && formatDay(person.joiningDate) === formatDay(was))) return;
  await keepWhatLeaveRestsOn(tx, companyId, { people: [{ ...person, joiningDate: was }], types: await readTypes(tx, companyId) }, (_, type) => [person, type]);
}
