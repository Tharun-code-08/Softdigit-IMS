import { Prisma } from '@prisma/client';
import { monthStart } from '../pay-months';
import { cutOf, type Limits, mostAdvance, mostCut, planMonths, wrongPlan } from './advance-plan';

const LIMITS: Limits = { months: 2, cuts: 12, part: 3 };
const D = (amount: number | string) => new Prisma.Decimal(amount);
const months = (...texts: string[]) => texts.map(monthStart);

it('all advances together are at most two months of pay, and a cut is at most a third of it', () => {
  const most = (fullMonth: number, open = 0) => [mostAdvance(D(fullMonth), D(open), LIMITS), mostCut(D(fullMonth), LIMITS)].map(Number);
  expect(most(18_000)).toEqual([36_000, 6_000]);
  expect(most(18_000, 10_000)).toEqual([26_000, 6_000]);
  // 90 an hour for 208 hours.
  expect(most(18_720)).toEqual([37_440, 6_240]);
  expect(most(18_000, 40_000)[0]).toBe(0);
  expect(mostCut(D(20_000), LIMITS).toString()).toBe('6666.66');
});

describe('a plan', () => {
  type Told = { cut: number | string; next?: string; first?: string; held?: string[]; skipped?: string[]; before?: { cut: number; skipped?: string[] } };
  const wrong = (left: number, { cut, next = '2027-01', first = '2027-01', held = [], skipped = [], before }: Told) =>
    wrongPlan({ left: D(left), cut: D(cut), months: planMonths(monthStart(next), monthStart(first), LIMITS).filter((month) => !months(...held).some((one) => one.getTime() === month.getTime())), skipped: months(...skipped), before: before ? { cut: D(before.cut), skipped: months(...(before.skipped ?? [])) } : null }, D(18_000), LIMITS);

  it('ends within twelve months from its first cut on', () => {
    expect(wrong(36_000, { cut: 3_000 })).toBeNull();
    expect(wrong(36_000, { cut: '2999.99' })).toEqual({ field: 'monthlyCut', text: 'At least ₹3,000 a month, so that it is paid back within 12 months.' });
    // Three months are left of it, and 833.33 leaves a paisa.
    const late = { next: '2027-10', before: { cut: 1_000 } };
    expect(wrong(2_500, { ...late, cut: '833.34' })).toBeNull();
    expect(wrong(2_500, { ...late, cut: '833.33' })).toEqual({ field: 'monthlyCut', text: 'At least ₹833.34 a month, so that it is paid back within 12 months.' });
    expect(planMonths(monthStart('2027-10'), monthStart('2027-01'), LIMITS)).toEqual(months('2027-10', '2027-11', '2027-12'));
  });

  it('takes no more than a third of the pay, and no more than is left', () => {
    expect(wrong(36_000, { cut: 6_000 })).toBeNull();
    expect(wrong(36_000, { cut: 6_001 })).toEqual({ field: 'monthlyCut', text: 'At most ₹6,000 a month, one third of the pay.' });
    expect(wrong(2_000, { cut: 2_001 })).toEqual({ field: 'monthlyCut', text: 'At most ₹2,000: more is not left.' });
  });

  it('skips as many months as leave enough others', () => {
    const skip = (cut: number, skipped: string[]) => wrong(12_000, { cut, skipped, before: { cut } });
    const three = ['2027-02', '2027-03', '2027-04'];
    expect(skip(1_000, three.slice(0, 1))).toEqual({ field: 'skipped', text: 'With this month skipped it is not paid back within 12 months.' });
    expect(skip(1_200, three.slice(0, 2))).toBeNull();
    expect(skip(1_200, three)).toEqual({ field: 'skipped', text: 'With these months skipped it is not paid back within 12 months.' });
    // A month that is paid already takes nothing, also when it comes after one that is not.
    const paid = { cut: 1_000, held: ['2027-02'], before: { cut: 1_000 } };
    expect(wrong(11_000, paid)).toBeNull();
    expect(wrong(11_000, { ...paid, skipped: ['2027-03'] })).toMatchObject({ field: 'skipped' });
  });

  it('is not asked again about what stays as it was', () => {
    // The pay is less now, and less is left than one cut: a month can still be skipped.
    expect(wrong(2_870.45, { cut: 4_000, next: '2027-03', skipped: ['2027-03'], before: { cut: 4_000 } })).toBeNull();
    // Small cuts made it late. More a month is always better, and so is a month less that is skipped.
    const late = { next: '2027-12' };
    expect(wrong(9_000, { ...late, cut: 2_000, before: { cut: 1_000 } })).toBeNull();
    expect(wrong(9_000, { ...late, cut: 1_000, before: { cut: 1_000, skipped: ['2027-12'] } })).toBeNull();
    expect(wrong(9_000, { ...late, cut: 900, before: { cut: 1_000 } })).toMatchObject({ field: 'monthlyCut' });
  });
});

it('a payslip takes the smallest of the cut, a third of its pay and what is left, from the first month on and in no skipped one', () => {
  const advance = { monthlyCut: D(4_000), firstCut: monthStart('2027-01'), skipped: months('2027-03'), open: D(6_000) };
  const cut = (month: string, pay = 18_000, more: Partial<typeof advance> = {}) => cutOf({ ...advance, ...more }, D(pay), monthStart(month), LIMITS)?.toString() ?? null;
  expect(['2026-12', '2027-01', '2027-02', '2027-03', '2028-06'].map((month) => cut(month))).toEqual([null, '4000', '4000', null, '4000']);
  expect([cut('2027-01', 9_893.59), cut('2027-01', 18_000, { open: D(2_000) }), cut('2027-01', 0)]).toEqual(['3297.86', '2000', null]);
});
