import type { EmployeeSalaryStructureLine, HrPayChange, PayLineUnit, PayType, Prisma } from '@prisma/client';
import { companyToday } from '../../../common/utils/tenant-today';
import { loadLinesOf, opener } from '../../employees/account-store';
import { type AccountFacts, type AccountLine, accountOn, isSameNumber } from '../../employees/bank-accounts';
import { maskNumber } from '../../employees/employee-secrets';
import { formatDay, NOT_CORRECTED, paidDays } from '../pay-lines';
import { later, rupees } from '../statutory/covers';
import { factsOf } from './pay-changes';
import type { PayChangeDto } from './pay-changes.dto';

type Db = Pick<Prisma.TransactionClient, 'hrPayChange' | 'hrBankAccount' | 'employeeSalaryStructureLine' | 'user' | 'tenantRegionalSettings'>;
const SHOWN = {
  employee: { select: { id: true, name: true, employeeCode: true } },
  component: { select: { id: true, name: true, percentOf: { select: { name: true } } } },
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

/** What people have, for all changes that are shown at once. */
type Held = { today: Date; accounts: Map<string, AccountLine[]>; pay: EmployeeSalaryStructureLine[] };
async function loadHeld(db: Db, companyId: string, rows: Row[]): Promise<Held> {
  const accountsOf = rows.filter(({ componentId }) => !componentId).map(({ employeeId }) => employeeId);
  const parts = rows.flatMap(({ employeeId, componentId }) => (componentId ? { employeeId, componentId } : []));
  const among = { employeeId: { in: parts.map(({ employeeId }) => employeeId) }, componentId: { in: [...new Set(parts.map(({ componentId }) => componentId))] } };
  return {
    today: await companyToday(db, companyId),
    accounts: accountsOf.length ? await loadLinesOf(db, companyId, accountsOf) : new Map(),
    pay: parts.length ? await db.employeeSalaryStructureLine.findMany({ where: { companyId, ...among, ...NOT_CORRECTED } }) : [],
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

/** What holds on the day without the change. */
function nowInWords(held: Held, row: Row): string {
  const { kind, employeeId, componentId, day, component, line: ending } = row;
  if (kind === 'BANK' || kind === 'UPI') return accountInWords(kind, accountBefore(held, kind, row));
  // The one that ends, and not what would count on that day.
  if (ending) return payInWords(ending, baseOf(row));
  const { pay } = held;
  const line = pay.find((one) => one.employeeId === employeeId && one.componentId === componentId && paidDays(one, { from: day, to: day }));
  return line ? payInWords(line, component!.percentOf) : 'None';
}

async function shown(db: Db, companyId: string, rows: Row[]): Promise<PayChangeDto[]> {
  const ids = [...new Set(rows.flatMap(({ askedById, decidedById }) => [askedById, ...(decidedById ? [decidedById] : [])]))];
  const users = new Map((await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map(({ id, name }) => [id, name]));
  const nameOf = (id: string) => users.get(id) ?? 'A former user';
  const held = await loadHeld(db, companyId, rows.filter(({ state }) => state === 'WAITING'));
  return rows.map((row) => {
    const { id, kind, employee, component, line, reason, state, askedById, askedAt, decidedById, decidedAt, decisionReason } = row;
    const isRefused = state === 'REFUSED';
    return {
      id, kind, employee, part: component?.name ?? null, now: isRefused && !line ? null : nowInWords(held, row), next: nextInWords(held, row), day: formatDay(isMistake(row) ? line!.effectiveFrom : row.day), reason, by: nameOf(askedById), at: askedAt.toISOString(),
      refused: isRefused ? { by: nameOf(decidedById!), at: decidedAt!.toISOString(), reason: decisionReason! } : null,
    };
  });
}

/** Everything that waits in the company, oldest first. */
export const waitingChanges = async (db: Db, companyId: string): Promise<PayChangeDto[]> =>
  shown(db, companyId, await db.hrPayChange.findMany({ where: { companyId, state: 'WAITING' }, include: SHOWN, orderBy: [{ askedAt: 'asc' }, { id: 'asc' }] }));

/** What waits for one person, and what was refused lately, newest first. */
export async function changesOf(db: Db, companyId: string, employeeId: string, kinds: HrPayChange['kind'][]): Promise<PayChangeDto[]> {
  const since = new Date(Date.now() - SHOWN_DAYS * 24 * 60 * 60 * 1000);
  return shown(db, companyId, await db.hrPayChange.findMany({
    where: { companyId, employeeId, kind: { in: kinds }, OR: [{ state: 'WAITING' }, { state: 'REFUSED', decidedAt: { gte: since } }] }, include: SHOWN, orderBy: [{ askedAt: 'desc' }, { id: 'desc' }],
  }));
}
