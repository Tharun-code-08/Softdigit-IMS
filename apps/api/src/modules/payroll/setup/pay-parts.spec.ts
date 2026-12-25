import { SalaryPartKind, SalaryWageGroup } from '@prisma/client';
import { partSettings, type PartFacts } from './pay-parts';

const part = (more: Partial<PartFacts> = {}): PartFacts => ({ name: 'HRA', type: 'EARNING', kind: null, wageGroup: null, ...more });
const refusal = (field: string) => expect.objectContaining({ status: 400, response: { message: expect.stringMatching(/^[A-Z][^.]*\.$/), details: { field } } });

/** With the ways to count for PF and ESI that each allows; the first is the start value. */
const PAY: [SalaryPartKind, SalaryWageGroup[]][] = [
  ['BASIC', ['FULL']], ['DEARNESS', ['FULL']],
  ['HOUSE_RENT', ['ALLOWANCE', 'FULL']], ['TRAVEL', ['ALLOWANCE', 'FULL']], ['COMMISSION', ['ALLOWANCE', 'FULL']], ['BONUS', ['ALLOWANCE', 'FULL']],
  ['SPECIAL', ['FULL', 'ALLOWANCE']], ['OTHER', ['FULL', 'ALLOWANCE']],
  ['BILL_REFUND', ['NEVER']],
];
const DEDUCTIONS: SalaryPartKind[] = ['DAMAGE', 'HOUSING', 'AMENITY', 'WELFARE_LOAN', 'COOPERATIVE', 'UNION', 'OLD_STATUTORY'];

describe('the kind of a pay part', () => {
  it.each(PAY)('%s is pay and counts as %j', (kind, groups) => {
    expect(partSettings(part(), { kind })).toEqual({ kind, wageGroup: groups[0] });
    for (const wageGroup of Object.values(SalaryWageGroup)) {
      const set = () => partSettings(part(), { kind, wageGroup });
      if (groups.includes(wageGroup)) expect(set()).toEqual({ kind, wageGroup });
      else expect(set).toThrow(refusal('wageGroup'));
    }
    expect(() => partSettings(part({ type: 'DEDUCTION' }), { kind })).toThrow(refusal('kind'));
  });

  it.each(DEDUCTIONS)('%s is a deduction and counts in no way', (kind) => {
    expect(partSettings(part({ type: 'DEDUCTION' }), { kind })).toEqual({ kind, wageGroup: null });
    expect(() => partSettings(part({ type: 'DEDUCTION' }), { kind, wageGroup: 'FULL' })).toThrow(refusal('wageGroup'));
    expect(() => partSettings(part(), { kind })).toThrow(refusal('kind'));
  });

  it('is one of these and no other', () => {
    expect([...PAY.map(([kind]) => kind), ...DEDUCTIONS].sort()).toEqual(Object.values(SalaryPartKind).sort());
  });

  it('stays with its group while nothing else is sent; another kind brings its own group', () => {
    const rent = part({ kind: 'HOUSE_RENT', wageGroup: 'FULL' });
    for (const sent of [{}, { kind: 'HOUSE_RENT' }, { wageGroup: 'FULL' }] as const) expect(partSettings(rent, sent)).toEqual({ kind: 'HOUSE_RENT', wageGroup: 'FULL' });
    expect(partSettings(rent, { wageGroup: 'ALLOWANCE' })).toEqual({ kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' });
    expect(partSettings(rent, { kind: 'TRAVEL' })).toEqual({ kind: 'TRAVEL', wageGroup: 'ALLOWANCE' });
  });

  it('comes before the group', () => {
    expect(partSettings(part(), {})).toEqual({ kind: null, wageGroup: null });
    expect(() => partSettings(part(), { wageGroup: 'FULL' })).toThrow(refusal('wageGroup'));
  });
});
