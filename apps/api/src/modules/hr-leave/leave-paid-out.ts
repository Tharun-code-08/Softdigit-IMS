import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { companyToday } from '../../common/utils/tenant-today';
import { recordHrChange } from '../employees/hr-history';
import { about } from '../hr-setup/hr-setup-changes';
import { mostToTake } from './balance';
import { writeDueCredits } from './due-credits';
import { leaveStartOf, type LeaveStaff, loadLeavePeople, readTypes, type StoredType } from './leave.loader';
import type { LeaveStart } from './leave-rules';

/** Unused earned leave that is paid out with the last pay. */

type Tx = Prisma.TransactionClient;
type Who = { companyId: string; employeeId: string; lastDay: Date };
type Earned = { person: LeaveStaff; type: StoredType; start: LeaveStart; today: Date; left: number };

/** How many days of earned leave can be paid out on the last working day. Null: leave had not begun here then, or the company has no earned leave. */
export async function earnedLeft(db: Tx, { companyId, employeeId, lastDay }: Who): Promise<Earned | null> {
  const today = await companyToday(db, companyId);
  const start = await leaveStartOf(db, companyId, today);
  if (!start || start.from > lastDay) return null;
  const type = (await readTypes(db, companyId)).find(({ kind, archived }) => kind === 'EARNED' && !archived);
  const [person] = type ? await loadLeavePeople(db, companyId, [employeeId]) : [];
  return type && person ? { person, type, start, today, left: mostToTake(person, type, start, lastDay) } : null;
}

const [OUT, BACK] = ['PAID_OUT', 'PAID_OUT_BACK'];
type Step = Who & { runId: string; ownerOnly: boolean };
const linesOf = (tx: Tx, { companyId, employeeId, runId }: Pick<Step, 'companyId' | 'employeeId' | 'runId'>) =>
  tx.hrLeaveLine.findMany({ where: { companyId, employeeId, OR: [{ key: { startsWith: `${OUT}:${runId}:` } }, { key: { startsWith: `${BACK}:${runId}:` } }] }, select: { typeId: true, key: true, days: true, type: { select: { name: true } } } });

/** Takes the days that a run pays off the balance. With lockLeave, and `earned` read after it. Each approval of a run writes a line of its own. */
export async function payOutLeave(tx: Tx, user: RequestUser, { companyId, employeeId, lastDay, runId, ownerOnly }: Step, { person, type, start, today }: Earned, days: number): Promise<void> {
  const now = new Date();
  // The days that it takes can be due and not written yet. From now on nothing takes them back.
  await writeDueCredits(tx, companyId, { types: [type], start, today, people: [person] }, now);
  const before = (await linesOf(tx, { companyId, employeeId, runId })).filter(({ key }) => key!.startsWith(`${OUT}:`)).length;
  await tx.hrLeaveLine.create({ data: { companyId, employeeId, typeId: type.id, day: lastDay, days: -days, kind: 'PAID_OUT', key: `${OUT}:${runId}:${before + 1}`, enteredById: user.id, enteredAt: now } });
  await recordHrChange(tx, user, { action: 'LEAVE_PAID_OUT', employeeId, runId, ownerOnly, changes: [about('leaveType', type.name), { field: 'leaveDays', to: String(days) }] });
}

/** For a run that goes back to draft: gives back what its last approval took. With lockLeave. */
export async function takeBackPaidOut(tx: Tx, user: RequestUser, step: Step): Promise<void> {
  const { companyId, employeeId, lastDay, runId, ownerOnly } = step;
  const lines = await linesOf(tx, step);
  const keys = new Set(lines.map(({ key }) => key));
  const open = lines.filter(({ key }) => key!.startsWith(`${OUT}:`)).map((line) => ({ ...line, back: line.key!.replace(OUT, BACK) })).filter(({ back }) => !keys.has(back));
  for (const { typeId, days, back, type } of open) {
    await tx.hrLeaveLine.create({ data: { companyId, employeeId, typeId, day: lastDay, days: days.negated(), kind: 'PAID_OUT', key: back, enteredById: user.id, enteredAt: new Date() } });
    await recordHrChange(tx, user, { action: 'LEAVE_PAID_OUT', employeeId, runId, ownerOnly, changes: [about('leaveType', type.name), { field: 'leaveDays', from: days.negated().toString(), to: null }] });
  }
}
