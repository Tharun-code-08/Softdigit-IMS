import type { HrPayChange, PayLineUnit, PayType, Prisma } from '@prisma/client';
import { loadLines } from '../../employees/account-store';
import { type AccountFacts, accountOn } from '../../employees/bank-accounts';
import { maskNumber } from '../../employees/employee-secrets';
import { formatDay, NOT_CORRECTED, paidDays } from '../pay-lines';
import { rupees } from '../statutory/covers';
import type { PayChangeDto } from './pay-changes.dto';

type Db = Pick<Prisma.TransactionClient, 'hrPayChange' | 'hrBankAccount' | 'employeeSalaryStructureLine' | 'user'>;
const SHOWN = {
  employee: { select: { id: true, name: true, employeeCode: true } },
  component: { select: { id: true, name: true, percentOf: { select: { name: true } } } },
  line: { select: { effectiveFrom: true } },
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

/** What was asked for. Without the number and the UPI ID once it is decided. */
function nextInWords({ kind, unit, amount, payType, component, line, day, isNone, holder, ifsc, hint, upiId, state }: Row): string {
  if (kind === 'PAY_SET') return payInWords({ unit: unit!, amount: amount!, payType: payType! }, component!.percentOf);
  if (kind === 'PAY_END') return line && day < line.effectiveFrom ? 'Taken out as a mistake' : 'Ends';
  if (isNone) return kind === 'BANK' ? 'No account' : 'No UPI ID';
  if (kind === 'UPI' && state !== 'WAITING') return 'Another UPI ID';
  return [holder, hint && maskNumber(hint), ifsc, upiId].filter(Boolean).join(', ') || 'Another account';
}

/** What holds on the day without the change. */
async function nowInWords(db: Db, { kind, companyId, employeeId, componentId, day, component }: Row): Promise<string> {
  if (kind === 'BANK' || kind === 'UPI') return accountInWords(kind, accountOn(await loadLines(db, { companyId, employeeId }), kind, day));
  const lines = await db.employeeSalaryStructureLine.findMany({ where: { companyId, employeeId, componentId: componentId!, ...NOT_CORRECTED } });
  const line = lines.find((one) => paidDays(one, { from: day, to: day }));
  return line ? payInWords(line, component!.percentOf) : 'None';
}

async function shown(db: Db, rows: Row[]): Promise<PayChangeDto[]> {
  const ids = [...new Set(rows.flatMap(({ askedById, decidedById }) => [askedById, ...(decidedById ? [decidedById] : [])]))];
  const users = new Map((await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map(({ id, name }) => [id, name]));
  const nameOf = (id: string) => users.get(id) ?? 'A former user';
  const all: PayChangeDto[] = [];
  for (const row of rows) {
    const { id, kind, employee, component, day, reason, state, askedById, askedAt, decidedById, decidedAt, decisionReason } = row;
    const isRefused = state === 'REFUSED';
    all.push({
      id, kind, employee, part: component?.name ?? null, now: isRefused ? null : await nowInWords(db, row), next: nextInWords(row), day: formatDay(day), reason, by: nameOf(askedById), at: askedAt.toISOString(),
      refused: isRefused ? { by: nameOf(decidedById!), at: decidedAt!.toISOString(), reason: decisionReason! } : null,
    });
  }
  return all;
}

/** Everything that waits in the company, oldest first. */
export const waitingChanges = async (db: Db, companyId: string): Promise<PayChangeDto[]> =>
  shown(db, await db.hrPayChange.findMany({ where: { companyId, state: 'WAITING' }, include: SHOWN, orderBy: [{ askedAt: 'asc' }, { id: 'asc' }] }));

/** What waits for one person, and what was refused lately, newest first. */
export async function changesOf(db: Db, companyId: string, employeeId: string, kinds: HrPayChange['kind'][]): Promise<PayChangeDto[]> {
  const since = new Date(Date.now() - SHOWN_DAYS * 24 * 60 * 60 * 1000);
  return shown(db, await db.hrPayChange.findMany({
    where: { companyId, employeeId, kind: { in: kinds }, OR: [{ state: 'WAITING' }, { state: 'REFUSED', decidedAt: { gte: since } }] }, include: SHOWN, orderBy: [{ askedAt: 'desc' }, { id: 'desc' }],
  }));
}
