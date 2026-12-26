import { Prisma, type SalaryWageGroup } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { parseDay } from '../pay-lines';
import type { PfCover } from '../statutory/contributions';
import { earning } from './month.testing';
import { NO_TAXES, statutoryLines, statutoryOf } from './statutory';

type Paid = [amount: number | string, group: SalaryWageGroup];
type Asked = { pf?: Partial<PfCover>; esi?: boolean; day?: string };
const statutory = (paid: Paid[], { pf, esi = true, day = '2026-11-30' }: Asked = {}) =>
  statutoryOf(paid.map((one) => earning(...one)), new Prisma.Decimal(18_000), { pf: { cover: 'PF_AND_PENSION', employeeOn: 'CEILING', employerOn: 'CEILING', ...pf }, esi }, PAY_LAW, parseDay(day));

describe('the wages that count', () => {
  it.each([
    ['allowances that are at most half', [[13_066.67, 'FULL'], [5_600, 'ALLOWANCE'], [1_866.67, 'ALLOWANCE']], '13066.67', 1_568],
    ['allowances above half', [[20_000, 'FULL'], [40_000, 'ALLOWANCE']], '30000', 3_000],
    ['a refunded bill beside them', [[20_000, 'FULL'], [40_000, 'ALLOWANCE'], [16_000, 'NEVER']], '30000', 3_000],
    ['exactly half', [[20_000, 'FULL'], [20_000, 'ALLOWANCE']], '20000', 2_400],
    ['half a paisa, rounded once', [[10_000, 'FULL'], ['12000.01', 'ALLOWANCE']], '11000.01', 1_320],
  ] as [string, Paid[], string, number][])('%s', (_what, paid, wages, pf) => {
    const result = statutory(paid);
    expect([result.wages.toString(), result.pf!.employee.toNumber(), result.esi!.wages]).toEqual([wages, pf, result.wages]);
  });
});

it('says since when each value holds that was used, and no other', () => {
  const always = { WAGES_ALLOWANCES: '2025-11-21', DEDUCTIONS_LIMIT: '2025-11-21' };
  const forPf = { PF_CEILING: '2026-09-17', PF_RATE: '2025-11-21', PF_PENSION: '2026-06-29', PF_INSURANCE: '2026-06-29' };
  const paid: Paid[] = [[18_000, 'FULL']];
  expect(statutory(paid).law).toEqual({ ...always, ...forPf, ESI_RATE: '2026-05-08', ESI_NO_SHARE: '2026-11-21' });
  // On that day the law lets nobody off yet.
  expect(statutory(paid, { day: '2026-10-31' }).law).toEqual({ ...always, ...forPf, ESI_RATE: '2026-05-08' });
  expect(statutory(paid, { pf: { cover: 'OUT' }, esi: false })).toEqual({ wages: new Prisma.Decimal(18_000), pf: null, esi: null, taxes: NO_TAXES, law: always });
});

describe('the lines of PF and ESI', () => {
  const lines = (...of: Parameters<typeof statutory>) => statutoryLines(statutory(...of), PAY_LAW, parseDay('2026-11-30'));
  const pfDetail = (wages: number, pf: Partial<PfCover> = {}) => lines([[wages, 'FULL']], { pf })[0].detail;

  it('take the share of the employee, and say on what', () => {
    const line = { source: 'RULE', type: 'DEDUCTION', wageGroup: null, countsForPt: null, taxable: null, componentId: null, inputId: null, owedId: null };
    expect(lines([[13_066.67, 'FULL']])).toEqual([
      { ...line, kind: 'PF', name: 'PF', amount: new Prisma.Decimal(1_568), detail: { of: 'PF', percent: 12, wages: '13067.00', on: 'WAGES' } },
      { ...line, kind: 'ESI', name: 'ESI', amount: new Prisma.Decimal(99), detail: { of: 'ESI', percent: 0.75, wages: '13066.67' } },
    ]);
  });

  it('PF says whether the ceiling or full pay counted', () => {
    expect(pfDetail(40_000)).toMatchObject({ wages: '25000.00', on: 'CEILING' });
    expect(pfDetail(40_000, { employeeOn: 'FULL_PAY' })).toMatchObject({ wages: '40000.00', on: 'FULL_PAY' });
    // Nothing is above the ceiling here.
    expect(pfDetail(25_000.4)).toMatchObject({ wages: '25000.00', on: 'WAGES' });
    expect(pfDetail(18_000, { employeeOn: 'FULL_PAY' })).toMatchObject({ wages: '18000.00', on: 'WAGES' });
  });

  it('are not there without an amount', () => {
    expect(lines([[0, 'FULL']])).toEqual([]);
    expect(lines([[18_000, 'FULL']], { pf: { cover: 'OUT' }, esi: false })).toEqual([]);
  });
});
