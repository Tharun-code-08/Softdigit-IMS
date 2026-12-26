import { SalaryPartKind, SalaryWageGroup } from '@prisma/client';
import { changesPayOfAll, markSettings, partSettings, reducedSetting, type PartFacts, taxMarks } from './pay-parts';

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

it('a mark is stored only where it is another one than the kind has, and goes with another kind', () => {
  const travel = { type: 'EARNING', kind: 'TRAVEL', countsForPt: false, taxable: null } as const;
  const none = { countsForPt: null, taxable: null };
  expect(markSettings(travel, 'TRAVEL', {})).toEqual({ countsForPt: false, taxable: null });
  expect(markSettings(travel, 'TRAVEL', { countsForPt: true, taxable: false })).toEqual({ countsForPt: null, taxable: false });
  expect(markSettings(travel, 'BONUS', {})).toEqual(none);
  expect(markSettings(travel, 'BONUS', { countsForPt: true })).toEqual({ countsForPt: true, taxable: null });
  const refused = (field: string, message: string) => expect.objectContaining({ status: 400, response: { message, details: { field } } });
  for (const field of ['countsForPt', 'taxable']) {
    expect(() => markSettings({ ...none, type: 'EARNING', kind: null }, null, { [field]: false })).toThrow(refused(field, 'Choose the kind first.'));
    expect(() => markSettings({ ...none, type: 'DEDUCTION', kind: 'DAMAGE' }, 'DAMAGE', { [field]: false })).toThrow(refused(field, 'Only an earning has this choice.'));
  }
});

it('a part counts for professional tax and as taxable pay as its kind says, unless somebody chose otherwise', () => {
  const marks = (kind: SalaryPartKind | null, countsForPt: boolean | null = null, taxable: boolean | null = null) => Object.values(taxMarks({ kind, countsForPt, taxable }));
  for (const [kind] of PAY) expect([kind, marks(kind)]).toEqual([kind, kind === 'BONUS' ? [false, true] : kind === 'BILL_REFUND' ? [false, false] : [true, true]]);
  for (const kind of [...DEDUCTIONS, null]) expect([kind, marks(kind)]).toEqual([kind, [null, null]]);
  expect([marks('BONUS', true), marks('TRAVEL', false, false)]).toEqual([[true, true], [false, false]]);
});

it('another kind, group, way of typing or choice for unpaid days changes the pay of everybody who has a part, and the same again does not', () => {
  const travel = { kind: 'TRAVEL', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: 'basic', reducedForUnpaid: true, countsForPt: null, taxable: null } as const;
  expect(changesPayOfAll(travel, { ...travel })).toBe(false);
  for (const other of [{ kind: 'BONUS' }, { wageGroup: 'FULL' }, { calc: 'FIXED' }, { percentOfId: 'special' }, { reducedForUnpaid: false }, { countsForPt: false }, { taxable: false }] as const) expect(changesPayOfAll(travel, { ...travel, ...other })).toBe(true);
  expect(changesPayOfAll({ ...travel, kind: null }, travel)).toBe(true);
  // As its kind says already.
  expect(changesPayOfAll(travel, { ...travel, countsForPt: true, taxable: true })).toBe(false);
});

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

  it('decides whether unpaid days have to make it less: only an earning can stay whole', () => {
    const travel = { type: 'EARNING', kind: 'TRAVEL', reducedForUnpaid: true } as const;
    const refused = expect.objectContaining({ status: 400, response: { message: 'Only an earning with a kind has this choice.', details: { field: 'reducedForUnpaid' } } });
    expect(reducedSetting(travel, undefined)).toBe(true);
    expect(reducedSetting(travel, false)).toBe(false);
    expect(reducedSetting({ ...travel, reducedForUnpaid: false }, undefined)).toBe(false);
    expect(reducedSetting({ ...travel, reducedForUnpaid: false }, true)).toBe(true);
    for (const part of [{ ...travel, kind: null }, { ...travel, type: 'DEDUCTION', kind: 'UNION' }] as const) {
      expect(reducedSetting(part, undefined)).toBe(true);
      expect(() => reducedSetting(part, false)).toThrow(refused);
    }
  });

  it('comes before the group', () => {
    expect(partSettings(part(), {})).toEqual({ kind: null, wageGroup: null });
    expect(() => partSettings(part(), { wageGroup: 'FULL' })).toThrow(refusal('wageGroup'));
  });
});
