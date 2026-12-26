import type { EmployeeSalaryStructureLine, HrPayChange, PayLineUnit, PayType, Prisma } from '@prisma/client';
import { idempotencyFingerprint } from '../../../common/utils/idempotency';
import { companyToday } from '../../../common/utils/tenant-today';
import { loadLinesOf, opener } from '../../employees/account-store';
import { type AccountFacts, type AccountLine, accountOn, isSameNumber } from '../../employees/bank-accounts';
import { maskNumber } from '../../employees/employee-secrets';
import { hasLeft } from '../../employees/leaving';
import { dayBefore, formatDay, paidDays } from '../pay-lines';
import { lastDayOfOldPart } from '../setup/old-deductions';
import { firstPayMonth } from '../setup/setup.loader';
import { later, rupees } from '../statutory/covers';
import { factsOf } from './pay-changes';
import type { PayChangeDto } from './pay-changes.dto';
import { effectsOfYes } from './pay-effects';

type Db = Pick<Prisma.TransactionClient, 'hrPayChange' | 'hrBankAccount' | 'employeeSalaryStructureLine' | 'hrPayroll' | 'user' | 'tenantRegionalSettings'>;
const SHOWN = {
  employee: { select: { id: true, name: true, employeeCode: true, status: true, isActive: true, exitDate: true } },
  component: { select: { id: true, name: true, type: true, kind: true, wageGroup: true, percentOf: { select: { name: true } } } },
  line: { select: { effectiveFrom: true, unit: true, amount: true, payType: true } },
} satisfies Prisma.HrPayChangeInclude;
type Row = Prisma.HrPayChangeGetPayload<{ include: typeof SHOWN }>;

/** So long a person's page shows what was refused. */
const SHOWN_DAYS = 30;

/** "₹18,000 a month", "₹90 an hour", "40% of Basic pay" */
const payInWords = ({ unit, amount, payType }: { unit: PayLineUnit; amount: Prisma.Decimal; payType: PayType }, percentOf: { name: string } | null): string =>
  (unit === 'PERCENT' ? `${amount.toString()}%${percentOf ? ` of ${percentOf.name}` : ''}` : `${rupees(amount)} ${payType === 'HOURLY' ? 'an hour' : 'a month'}`);

/** "Asha Rao, •••• 6789, HDFC0000123", or a UPI ID */
const accountInWords = (way: 'BANK' | 'UPI', facts: AccountFacts | null): string => {
  const known = facts && [facts.holder, facts.sealed && maskNumber(facts.sealed.hint), facts.ifsc, facts.upiId].filter(Boolean).join(', ');
  return known || (way === 'BANK' ? 'No account' : 'No UPI ID');
};

/** The part that a percentage is taken of. Not of a refused one: the part can be a percentage of something else since. */
const baseOf = ({ component, state }: Row) => (state === 'REFUSED' ? null : component!.percentOf);
/** A last day before the first one says that the pay was a mistake. */
const isMistake = ({ day, line }: Row) => !!line && day < line.effectiveFrom;

/** What was asked for. Without the number and the UPI ID once it is decided. */
function nextInWords(held: Held, row: Row): string {
  const { kind, unit, amount, payType, isNone, holder, ifsc, hint, upiId, state } = row;
  if (kind === 'PAY_SET') return payInWords({ unit: unit!, amount: amount!, payType: payType! }, baseOf(row));
  if (kind === 'PAY_END') return isMistake(row) ? 'Taken out as a mistake' : 'Ends';
  if (isNone) return kind === 'BANK' ? 'No account' : 'No UPI ID';
  if (kind === 'UPI' && state !== 'WAITING') return 'Another UPI ID';
  return [holder, hint && `${maskNumber(hint)}${endsAsBefore(held, row) ? ' (another number)' : ''}`, ifsc, upiId].filter(Boolean).join(', ') || 'Another account';
}

/** What people have, for all changes that are shown at once. `pay`: also the lines that do not count. */
type Held = { today: Date; accounts: Map<string, AccountLine[]>; pay: EmployeeSalaryStructureLine[]; firstMonth: Date | null };
async function loadHeld(db: Db, companyId: string, rows: Row[]): Promise<Held> {
  const accountsOf = rows.filter(({ componentId }) => !componentId).map(({ employeeId }) => employeeId);
  const parts = rows.flatMap(({ employeeId, componentId }) => (componentId ? { employeeId, componentId } : []));
  const among = { employeeId: { in: parts.map(({ employeeId }) => employeeId) }, componentId: { in: [...new Set(parts.map(({ componentId }) => componentId))] } };
  return {
    today: await companyToday(db, companyId),
    accounts: accountsOf.length ? await loadLinesOf(db, companyId, accountsOf) : new Map(),
    pay: parts.length ? await db.employeeSalaryStructureLine.findMany({ where: { companyId, ...among } }) : [],
    firstMonth: parts.length ? await firstPayMonth(db, companyId) : null,
  };
}

/** The account that a yes would end. One whose day has passed starts on the day of the yes, so then it is what holds today. */
const accountBefore = ({ today, accounts }: Held, way: 'BANK' | 'UPI', { employeeId, day }: Row) => accountOn(accounts.get(employeeId) ?? [], way, later(day, today));

/** Whether another number looks like the one before, because only its end is shown. */
function endsAsBefore(held: Held, row: Row): boolean {
  const before = accountBefore(held, 'BANK', row)?.sealed;
  const { sealed } = factsOf(row);
  const { companyId, employeeId } = row;
  return !!before && !!sealed && before.hint === sealed.hint && isSameNumber(sealed, before, opener({ companyId, employeeId })) !== true;
}

const linesOf = ({ pay }: Held, { employeeId, componentId }: Row) => pay.filter((line) => line.employeeId === employeeId && line.componentId === componentId);

/** What holds on the day without the change. */
function nowInWords(held: Held, row: Row): string {
  const { kind, day, component, line: ending } = row;
  if (kind === 'BANK' || kind === 'UPI') return accountInWords(kind, accountBefore(held, kind, row));
  // The one that ends, and not what would count on that day.
  if (ending) return payInWords(ending, baseOf(row));
  const line = linesOf(held, row).find((one) => paidDays(one, { from: day, to: day }));
  return line ? payInWords(line, component!.percentOf) : 'None';
}

/** The accounts that are planned after the one asked for: each still takes over on its day. */
function accountsAfter({ today, accounts }: Held, { kind, employeeId, day }: Row): Pick<PayChangeDto, 'until' | 'others'> {
  const way = kind as 'BANK' | 'UPI';
  const lines = accounts.get(employeeId) ?? [];
  const from = later(day, today);
  const days = [...new Set(lines.flatMap(({ way: ofWay, validFrom }) => (ofWay === way && validFrom && validFrom > from ? validFrom.getTime() : [])))].sort((a, b) => a - b).map((time) => new Date(time));
  const others = days.map((first, at) => ({ pay: accountInWords(way, accountOn(lines, way, first)), from: formatDay(first), until: days[at + 1] ? formatDay(dayBefore(days[at + 1])) : null, effect: 'STAYS' as const }));
  return { until: days.length ? formatDay(dayBefore(days[0])) : null, others };
}

/** What a yes today does beside what was asked for. `seen` is another one as soon as something of it is. */
function yesToday(held: Held, row: Row, now: string | null): Pick<PayChangeDto, 'until' | 'others' | 'seen'> {
  const { state, component, lineId, day } = row;
  if (state !== 'WAITING') return { until: null, others: [], seen: null };
  if (!component) return { ...accountsAfter(held, row), seen: null };
  const { today, firstMonth } = held;
  // From the first month on such a part is refused at the yes.
  const lastDay = !lineId && firstMonth && day < firstMonth ? lastDayOfOldPart(component, day, firstMonth) : null;
  const yes = effectsOfYes(linesOf(held, row), { lineId, day, lastDay }, new Date(), today);
  const until = yes.until && formatDay(yes.until);
  const others = yes.others.map(({ line, effect, until: last }) => ({ pay: payInWords(line, component.percentOf), from: formatDay(line.effectiveFrom), until: last && formatDay(last), effect }));
  return { until, others, seen: idempotencyFingerprint({ now, until, others }) };
}

/** Null for somebody who works here, also when a last day is known already. */
function leftOn({ exitDate, ...person }: Row['employee'], today: Date): PayChangeDto['employee']['left'] {
  if (exitDate ? exitDate < today : hasLeft(person)) return { on: exitDate && formatDay(exitDate) };
  return null;
}

async function shown(db: Db, companyId: string, rows: Row[]): Promise<PayChangeDto[]> {
  const ids = [...new Set(rows.flatMap(({ askedById, decidedById }) => [askedById, ...(decidedById ? [decidedById] : [])]))];
  const users = new Map((await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map(({ id, name }) => [id, name]));
  const nameOf = (id: string) => users.get(id) ?? 'A former user';
  const held = await loadHeld(db, companyId, rows.filter(({ state }) => state === 'WAITING'));
  return rows.map((row) => {
    const { id, kind, employee, component, line, reason, state, askedById, askedAt, decidedById, decidedAt, decisionReason } = row;
    const isRefused = state === 'REFUSED';
    const now = isRefused && !line ? null : nowInWords(held, row);
    return {
      id, kind, employee: { id: employee.id, name: employee.name, employeeCode: employee.employeeCode, left: leftOn(employee, held.today) }, part: component?.name ?? null, now, next: nextInWords(held, row), day: formatDay(isMistake(row) ? line!.effectiveFrom : row.day), reason, by: nameOf(askedById), at: askedAt.toISOString(),
      ...yesToday(held, row, now),
      refused: isRefused ? { by: nameOf(decidedById!), at: decidedAt!.toISOString(), reason: decisionReason! } : null,
    };
  });
}

/** Everything that waits in the company, oldest first. With an id: only that one. */
export const waitingChanges = async (db: Db, companyId: string, id?: string): Promise<PayChangeDto[]> =>
  shown(db, companyId, await db.hrPayChange.findMany({ where: { id, companyId, state: 'WAITING' }, include: SHOWN, orderBy: [{ askedAt: 'asc' }, { id: 'asc' }] }));

/** What waits for one person, and what was refused lately, newest first. */
export async function changesOf(db: Db, companyId: string, employeeId: string, kinds: HrPayChange['kind'][]): Promise<PayChangeDto[]> {
  const since = new Date(Date.now() - SHOWN_DAYS * 24 * 60 * 60 * 1000);
  return shown(db, companyId, await db.hrPayChange.findMany({
    where: { companyId, employeeId, kind: { in: kinds }, OR: [{ state: 'WAITING' }, { state: 'REFUSED', decidedAt: { gte: since } }] }, include: SHOWN, orderBy: [{ askedAt: 'desc' }, { id: 'desc' }],
  }));
}
