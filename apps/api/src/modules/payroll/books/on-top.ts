import { type PayslipStatutory, Prisma } from '@prisma/client';
import type { LineDetail } from '../month/month-lines';
import type { BookedLine, BookedSlip } from './salary-amounts';

type Row = Pick<PayslipStatutory, 'pension' | 'pfEmployer' | 'insurance' | 'esiEmployer'>;
const add = (amounts: (Prisma.Decimal.Value | null)[]) => amounts.reduce<Prisma.Decimal>((sum, amount) => sum.plus(amount ?? 0), new Prisma.Decimal(0));

/** What the company pays on top of a payslip. For PF of an earlier month also the share of the employee, when it pays that. */
export function onTopOf(rows: readonly Row[], lines: readonly Pick<BookedLine, 'detail'>[]): BookedSlip['company'] {
  const missed = lines.flatMap(({ detail }) => { const from = detail as LineDetail | null; return from?.of === 'PF_MISSED' ? [from.pension, from.employer, from.insurance, from.paidBy === 'COMPANY' ? from.employee : null] : []; });
  return { pf: add([...rows.flatMap((row) => [row.pension, row.pfEmployer, row.insurance]), ...missed]), esi: add(rows.map(({ esiEmployer }) => esiEmployer)), welfareFund: add([]) };
}
