import { Prisma } from '@prisma/client';
import { PAY_LAW } from '../../hr-settings/law-rows.testing';
import { parseDay } from '../pay-lines';
import { pfOf } from '../statutory/contributions';
import { companyPart, countedWages, type GroupedLine, statutoryRow, type StatutoryRow } from './company-part';
import type { MonthLine } from './month-lines';
import { deduction, earning, november, pfFrom } from './month.testing';
import { NO_TAXES, statutoryOf } from './statutory';

const EMPTY = {
  pfCover: null, pfEmployeeOn: null, pfEmployerOn: null, pfWages: null, pensionWages: null, insuranceWages: null, pfEmployee: null, pension: null, pfEmployer: null, insurance: null,
  esiWages: null, esiEmployee: null, esiEmployer: null, ...NO_TAXES,
};
const PF = pfFrom('2026-10', 'PF_AND_PENSION');
const stored = (lines: MonthLine[], { pf = PF, esi = true, fullMonth = 18_000 } = {}): StatutoryRow =>
  ({ ...EMPTY, ...statutoryRow(statutoryOf(lines, new Prisma.Decimal(fullMonth), { pf, esi }, PAY_LAW, november.end)) }) as StatutoryRow;
const missed = (paidBy: 'COMPANY' | 'EMPLOYEE'): GroupedLine =>
  deduction('PF_MISSED', 0, { detail: { of: 'PF_MISSED', month: '2026-10', wages: '18000.00', employee: '2160.00', pension: '1499.00', employer: '661.00', insurance: '90.00', paidBy, consent: null } });

describe('what the company pays on top', () => {
  const lines = [earning(18_000)];

  it('is its PF, pension, insurance and ESI, and all of them together', () => {
    expect(companyPart([stored(lines)], lines)).toEqual({ pf: '661.00', pension: '1499.00', insurance: '90.00', esi: '585.00', welfareFund: '0.00', missedPf: '0.00', total: '2835.00' });
    expect(companyPart([stored(lines), stored([earning(2_000)])], lines)).toEqual({ pf: '734.00', pension: '1666.00', insurance: '100.00', esi: '650.00', welfareFund: '0.00', missedPf: '0.00', total: '3150.00' });
  });

  it('for PF of an earlier month holds the share of the employee only when the company pays it', () => {
    const part = (paidBy: 'COMPANY' | 'EMPLOYEE') => companyPart([stored(lines, { esi: false })], [...lines, missed(paidBy)]);
    expect([part('COMPANY')?.missedPf, part('EMPLOYEE')?.missedPf]).toEqual(['4410.00', '2250.00']);
    expect(part('COMPANY')?.total).toBe('6660.00');
  });

  it('holds ESI also when the employee pays no share of it', () => {
    const low = [earning(4_576)];
    const row = stored(low, { fullMonth: 4_576 });
    expect([row.esiEmployee?.toNumber(), row.esiEmployer?.toNumber()]).toEqual([0, 149]);
    expect(companyPart([row], low)).toEqual({ pf: '168.00', pension: '381.00', insurance: '23.00', esi: '149.00', welfareFund: '0.00', missedPf: '0.00', total: '721.00' });
  });

  it('holds its share of the welfare fund', () => {
    const row = { ...stored(lines), welfareEmployee: new Prisma.Decimal(20), welfareEmployer: new Prisma.Decimal(40) };
    expect(companyPart([row], lines)).toMatchObject({ welfareFund: '40.00', total: '2875.00' });
  });

  it('is unknown for a payslip that an older server calculated', () => {
    expect([companyPart([], lines), countedWages([], lines, PAY_LAW)]).toEqual([null, null]);
  });
});

it('the row of somebody in neither scheme has only the wages and the law', () => {
  const row = statutoryRow(statutoryOf([earning(18_000)], new Prisma.Decimal(18_000), { pf: pfFrom('2026-10', 'OUT'), esi: false }, PAY_LAW, november.end));
  expect(row).toEqual({ wages: new Prisma.Decimal(18_000), ...NO_TAXES, law: { WAGES_ALLOWANCES: '2025-11-21', DEDUCTIONS_LIMIT: '2025-11-21' } });
});

it('the row has what each side pays on', () => {
  const [full, base] = [new Prisma.Decimal(40_000), new Prisma.Decimal(25_000)];
  const pf = { ...PF, employeeOn: 'FULL_PAY' } as const;
  expect(pfOf(full, pf, PAY_LAW, november.end)?.employee.toNumber()).toBe(4_800);
  expect(stored([earning(40_000)], { pf, esi: false })).toMatchObject({
    pfCover: 'PF_AND_PENSION', pfEmployeeOn: 'FULL_PAY', pfEmployerOn: 'CEILING', pfWages: full, pensionWages: base, insuranceWages: base, esiWages: null,
  });
});

describe('the wages that counted', () => {
  const counted = (lines: MonthLine[]) => countedWages([stored(lines)], lines, PAY_LAW);

  it('hold the part of the allowances above the share that the law leaves out', () => {
    expect(counted([earning('13066.67'), earning('5600.00', 'ALLOWANCE'), earning('1866.67', 'ALLOWANCE')])).toEqual({ full: '13066.67', allowance: '7466.67', percent: 50, above: '0.00', counted: '13066.67' });
    expect(counted([earning(20_000), earning(40_000, 'ALLOWANCE'), earning(16_000, 'NEVER')])).toEqual({ full: '20000.00', allowance: '40000.00', percent: 50, above: '10000.00', counted: '30000.00' });
  });

  it('say the share of the row that was used, also when the law has another one since', () => {
    const later = { ...PAY_LAW[0], key: 'WAGES_ALLOWANCES', validFrom: parseDay('2026-11-30'), value: { percent: 40 } };
    const lines = [earning(20_000), earning(40_000, 'ALLOWANCE')];
    expect(countedWages([stored(lines)], lines, [...PAY_LAW, later])).toMatchObject({ percent: 50, above: '10000.00' });
  });
});
