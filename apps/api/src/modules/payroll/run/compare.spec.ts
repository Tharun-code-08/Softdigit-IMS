import { Prisma } from '@prisma/client';
import { deduction, earning, january, numberOf, personWith } from '../month/month.testing';
import { entry } from '../pay-entries.testing';
import { parseDay } from '../pay-lines';
import { causesOf, firstCauses, isBigChange, netOf, type SlipLine } from './compare';
import { basic, HOURLY, JANUARY, OLD_DECEMBER, slipOf } from './slips.testing';

it.each([
  [16_200, 17_820, false], [16_200, 17_820.01, true], [16_200, 14_580, false], [16_200, 14_579.99, true], [0, 0, false], [0, 0.01, true], [-100, -110, false], [-100, -111, true],
])('from %s to %s: a change of more than a tenth is %s', (before, now, isBig) => expect(isBigChange(new Prisma.Decimal(before), new Prisma.Decimal(now))).toBe(isBig));

describe('what is another one than in the month before', () => {
  const inDecember = (before: SlipLine[], now: SlipLine[]) => causesOf(before, now, 'in December 2026');

  it('is named by the part, the biggest difference first', () => {
    const causes = inDecember(OLD_DECEMBER, JANUARY);
    expect(causes).toEqual([
      'Damage ₹5,455, not in December 2026', 'PF ₹2,160, not in December 2026', 'PF ₹1,800, only in December 2026',
      'Professional tax ₹1,250, not in December 2026', 'ESI ₹135, not in December 2026',
    ]);
    expect(firstCauses(causes)).toEqual([...causes.slice(0, 3), 'And 2 more']);
    expect(firstCauses(causes.slice(0, 3))).toEqual(causes.slice(0, 3));
    expect([OLD_DECEMBER, JANUARY].map((lines) => netOf(lines).toNumber())).toEqual([16_200, 9_000]);
  });

  it('is more or less of a part that was there before, and nothing about the others', () => {
    const february = [...JANUARY.filter(({ name }) => !['Damage', 'Professional tax'].includes(name)), deduction('DAMAGE', 545, { source: 'OWED', componentId: 'damage', name: 'Damage' })];
    expect(causesOf(JANUARY, february, 'in January 2027')).toEqual(['Damage ₹4,910 less', 'Professional tax ₹1,250, only in January 2027']);
    expect(netOf(february).toNumber()).toBe(15_160);
  });

  it('adds up two lines of one part, and leaves out a line of 0', () => {
    const damage = (amount: number) => deduction('DAMAGE', amount, { componentId: 'damage', name: 'Damage' });
    expect(inDecember([damage(300)], [damage(200), damage(100), deduction('PF_MISSED', 0)])).toEqual([]);
  });

  it('keeps two half-years of professional tax apart, and knows one of them under each name', () => {
    const tax = (halfYear: string, amount: number, name: string) =>
      deduction('PROFESSIONAL_TAX', amount, { name, detail: { of: 'PROFESSIONAL_TAX', halfYear, place: { id: 'p', name: 'Madurai' }, income: null, amount, taken: '0.00', chosen: true, law: {} } });
    expect(inDecember([], [tax('2026-04-01', 1_250, 'Professional tax for April to September 2026'), tax('2026-10-01', 690, 'Professional tax')])).toEqual([
      'Professional tax for April to September 2026 ₹1,250, not in December 2026', 'Professional tax ₹690, not in December 2026',
    ]);
    expect(inDecember([tax('2026-10-01', 1_250, 'Professional tax')], [tax('2026-10-01', 560, 'Professional tax for October 2026 to March 2027')])).toEqual(['Professional tax for October 2026 to March 2027 ₹690 less']);
  });

  it('two of the same size are in the order of their names', () => {
    const now = [deduction('UNION', 100, { name: 'Union fee' }), deduction('DAMAGE', 100, { name: 'Damage' })];
    expect(inDecember([], now)).toEqual(['Damage ₹100, not in December 2026', 'Union fee ₹100, not in December 2026']);
  });

  it('says the days or hours that are behind it', () => {
    const full = slipOf(personWith([basic()]), january);
    const days = (...of: Parameters<typeof personWith>) => inDecember(full, slipOf(personWith(...of), january));
    expect(days([basic()], [numberOf('UNPAID_DAYS', 2)])).toEqual(['Basic pay ₹1,161.29 less (2 unpaid days)']);
    // 13 of 31 days of 18,000 are 7,548.39.
    expect(days([basic()], [], { joiningDate: parseDay('2027-01-19') })).toEqual(['Basic pay ₹10,451.61 less (13 of 31 days)']);
    // One of them unpaid: 12 of 31 days are 6,967.74.
    expect(days([basic()], [numberOf('UNPAID_DAYS', 1)], { joiningDate: parseDay('2027-01-19') })).toEqual(['Basic pay ₹11,032.26 less (13 of 31 days, 1 unpaid day)']);
    expect(days([basic(20_000)])).toEqual(['Basic pay ₹2,000 more']);
    const hours = (number: number) => slipOf(personWith([entry('basic', 90, '2026-01-01', HOURLY)], [numberOf('HOURS', number)], HOURLY), january);
    expect(inDecember(hours(160), hours(176))).toEqual(['Basic pay ₹1,440 more (176 hours)']);
  });

  it('does not name unpaid days for a part that is paid in spite of them', () => {
    const phone = (amount: number) => slipOf(personWith([entry('phone', amount, '2026-01-01')], [numberOf('UNPAID_DAYS', 2)]), january);
    expect(inDecember(phone(500), phone(600))).toEqual(['Phone ₹100 more']);
  });
});

it('what settles an earlier month and each advance is a part of its own', () => {
  const [pay, pf] = [earning(18_000), deduction('PF', 2_160, { name: 'PF' })];
  const now = [
    pay, { ...earning(2_000), kind: 'ARREARS' as const, name: 'Arrears for November 2026' }, { ...earning(600), kind: 'ARREARS' as const, name: 'Arrears for December 2026' },
    pf, deduction('PF', 240, { name: 'PF for November 2026' }), deduction('ADVANCE', 3_000, { name: 'Advance of 3 November 2026' }),
  ];
  expect(causesOf([pay, pf, deduction('ADVANCE', 2_500, { name: 'Advance of 3 November 2026' })], now, 'in December 2026')).toEqual([
    'Arrears for November 2026 ₹2,000, not in December 2026', 'Arrears for December 2026 ₹600, not in December 2026', 'Advance of 3 November 2026 ₹500 more', 'PF for November 2026 ₹240, not in December 2026',
  ]);
});
