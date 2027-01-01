import { Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { type OwedRow, takenInReview } from './advances.view';

const userOf = (role: RoleName) => ({ id: 'u1', companyId: 'c1', role }) as unknown as RequestUser;
const [owner, hr] = [userOf(RoleName.OWNER), userOf(RoleName.SALES)];
type Run = Partial<{ status: 'REVIEW' | 'APPROVED' | 'PAID'; periodMonth: number; ownerOnly: boolean }>;
const cut = (amount: number, run: Run = {}) =>
  ({ amount: new Prisma.Decimal(amount), payslip: { run: { id: `run-${run.periodMonth ?? 1}-${run.ownerOnly ?? false}`, status: 'REVIEW', periodYear: 2027, periodMonth: 1, ownerOnly: false, ...run } } }) as unknown as OwedRow['payslipLines'][number];
const paidBack = (takenBackAt: Date | null = null) => ({ takenBackAt }) as unknown as OwedRow['payments'][number];

describe('an advance that only a run in review has cut', () => {
  it('is named with the run, which goes back first', () => {
    const text = '₹2,000 of this advance is cut by the run for January 2027, which is not approved yet. Send that run back to draft first. Then the advance can be closed as entered by mistake.';
    expect([takenInReview(owner, { payments: [], payslipLines: [cut(2_000)] }), takenInReview(hr, { payments: [paidBack(new Date())], payslipLines: [cut(2_000), cut(0, { status: 'APPROVED' })] })]).toEqual([text, text]);
    expect(takenInReview(owner, { payments: [], payslipLines: [cut(2_000), cut(500.5, { ownerOnly: true })] })).toBe(
      '₹2,500.50 of this advance is cut by the run for January 2027 and your own run for January 2027, which are not approved yet. Send those runs back to draft first. Then the advance can be closed as entered by mistake.',
    );
  });

  it('is not said where something else is gone too, or nothing is', () => {
    const nothing = [
      { payments: [], payslipLines: [] }, { payments: [paidBack()], payslipLines: [cut(2_000)] },
      ...(['APPROVED', 'PAID'] as const).map((status) => ({ payments: [], payslipLines: [cut(2_000), cut(2_000, { status, periodMonth: 2 })] })),
    ];
    for (const row of nothing) expect(takenInReview(owner, row)).toBeNull();
  });

  it('is not said to others of a run of the Owner', () => {
    const row = { payments: [], payslipLines: [cut(2_000, { ownerOnly: true })] };
    expect([takenInReview(hr, row), takenInReview(owner, row)]).toEqual([null, expect.stringContaining('your own run for January 2027')]);
  });
});
