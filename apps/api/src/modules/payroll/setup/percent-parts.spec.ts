import { Prisma } from '@prisma/client';
import { parseDay } from '../pay-lines';
import { assertPercentage, assertUnit, percentSettings } from './percent-parts';

type Part = Parameters<typeof assertPercentage>[0];
type Base = NonNullable<Parameters<typeof assertPercentage>[1]>;

const rent: Part = { id: 'rent', type: 'EARNING', kind: 'HOUSE_RENT', calc: 'PERCENT' };
const basic: Base = { id: 'basic', name: 'Basic pay', type: 'EARNING', calc: 'FIXED', isActive: true };
const unused = { percentLines: 0, asBase: [] };
const refusal = (field: string, message: string) => expect.objectContaining({ status: 400, response: { message, details: { field } } });

describe('a pay part that is a percentage of another one', () => {
  it('is an earning with a kind, of another earning that is an amount and in use', () => {
    for (const id of ['rent', null]) expect(() => assertPercentage({ ...rent, id }, basic, unused)).not.toThrow();
    expect(() => assertPercentage({ ...rent, type: 'DEDUCTION', kind: 'UNION' }, basic, unused)).toThrow(refusal('calc', 'A deduction is always an amount.'));
    expect(() => assertPercentage({ ...rent, kind: null }, basic, unused)).toThrow(refusal('calc', 'Say what this part is before you make it a percentage.'));
    for (const base of [null, { ...basic, type: 'DEDUCTION' }, { ...basic, calc: 'PERCENT' }, { ...basic, id: 'rent' }] as const) {
      expect(() => assertPercentage(rent, base, unused)).toThrow(refusal('percentOfId', 'Choose another earning that is an amount.'));
    }
    expect(() => assertPercentage(rent, { ...basic, isActive: false }, unused)).toThrow(refusal('percentOfId', 'Basic pay is switched off. Switch it on first.'));
  });

  it('has no percentage of itself: a part that others are a percentage of stays an amount', () => {
    const [house, travel] = [{ id: 'house', name: 'House rent' }, { id: 'travel', name: 'Travel' }];
    for (const [parts, message] of [
      [[house], 'House rent is a percentage of this part. Change or switch that one off first.'],
      [[house, travel], 'House rent and Travel are a percentage of this part. Change or switch them off first.'],
    ] as const) {
      const conflict = expect.objectContaining({ status: 409, response: { code: 'PERCENT_OF_IT', message, details: { parts } } });
      expect(() => assertPercentage(rent, basic, { percentLines: 0, asBase: [...parts] })).toThrow(conflict);
    }
  });

  it('stays one, and of the same part, while somebody has a percentage of it', () => {
    const message = 'Somebody has a percentage of this part already, so it stays as it is. Add a new part, and end this one.';
    const conflict = expect.objectContaining({ status: 409, response: { code: 'PART_HAS_LINES', message } });
    for (const calc of ['PERCENT', 'FIXED'] as const) expect(() => assertPercentage({ ...rent, calc }, basic, { percentLines: 1, asBase: [] })).toThrow(conflict);
    expect(() => assertPercentage({ ...rent, calc: 'FIXED' }, null, unused)).not.toThrow();
  });

  it('keeps its other part until another one is chosen, and has none once it is an amount', () => {
    const [amount, ofBasic] = [{ calc: 'FIXED', percentOfId: null }, { calc: 'PERCENT', percentOfId: 'basic' }] as const;
    expect(percentSettings(amount, {})).toEqual(amount);
    expect(percentSettings(amount, ofBasic)).toEqual(ofBasic);
    expect(percentSettings(ofBasic, {})).toEqual(ofBasic);
    expect(percentSettings(ofBasic, { percentOfId: 'dearness' })).toEqual({ calc: 'PERCENT', percentOfId: 'dearness' });
    expect(percentSettings(ofBasic, { calc: 'FIXED' })).toEqual(amount);
    expect(percentSettings(amount, { calc: 'PERCENT' })).toEqual({ calc: 'PERCENT', percentOfId: null });
  });
});

describe('what can be typed for a part', () => {
  const [house, january] = [{ name: 'House rent', calc: 'PERCENT' }, parseDay('2027-01-01')] as const;
  const type = (unit: 'AMOUNT' | 'PERCENT', amount: number, from: string, { part = house as Parameters<typeof assertUnit>[0], firstMonth = january as Date | null, percentage = null as Parameters<typeof assertUnit>[3]['percentage'], isOn = true } = {}) =>
    () => assertUnit(part, basic, { unit, amount, effectiveFrom: parseDay(from) }, { firstMonth, percentage, isOn });
  const conflict = (code: string, message: string) => expect.objectContaining({ status: 409, response: { code, message } });
  const RANGE = 'Type a percentage from 0.01 to 1,000.';

  it('no amount in the place of a percentage while the new payroll is switched off, and nobody is asked for a percentage then', () => {
    const paused = conflict('PAYROLL_PAUSED', 'House rent is a percentage of Basic pay from January 2027 on, and the new payroll is switched off at the moment.');
    expect(type('AMOUNT', 7_200, '2027-01-01', { isOn: false })).toThrow(paused);
    expect(type('AMOUNT', 7_200, '2026-12-01', { isOn: false })).not.toThrow();
  });

  it('an amount for an amount, on any day', () => {
    const part = { name: 'Travel', calc: 'FIXED' } as const;
    for (const from of ['2026-01-01', '2027-06-01']) expect(type('AMOUNT', 2_000, from, { part })).not.toThrow();
    expect(type('PERCENT', 40, '2027-01-01', { part })).toThrow(refusal('amount', 'Travel is an amount, not a percentage.'));
  });

  it('a percentage from the first month of the new payroll on', () => {
    for (const amount of [0.01, 40, 1_000]) expect(type('PERCENT', amount, '2027-01-01')).not.toThrow();
    for (const amount of [0, 1_000.01]) expect(type('PERCENT', amount, '2027-01-01')).toThrow(refusal('amount', RANGE));
    expect(type('PERCENT', 40, '2026-12-31')).toThrow(refusal('effectiveFrom', 'Choose 1 January 2027 or a later day. A percentage does not count before.'));
    expect(type('PERCENT', 40, '2027-01-01', { firstMonth: null })).toThrow(conflict('PERCENT_FROM_START', 'A percentage counts only in the new payroll. The Owner starts it on Pay setup first.'));
  });

  it('for a percentage an amount only before the first month, and only until a percentage is typed', () => {
    expect(type('AMOUNT', 7_200, '2026-12-31')).not.toThrow();
    expect(type('AMOUNT', 7_200, '2027-06-01', { firstMonth: null })).not.toThrow();
    // An older page sends 40 and means a percentage: it must not become 40 rupees.
    expect(type('AMOUNT', 40, '2027-01-01')).toThrow(refusal('amount', `House rent is a percentage of Basic pay from January 2027 on. ${RANGE}`));
    const percentage = { amount: new Prisma.Decimal('33.50'), effectiveFrom: january };
    const follows = conflict('PERCENT_FOLLOWS', 'House rent is 33.5% of Basic pay from 1 January 2027 on. Take that line out first.');
    for (const firstMonth of [january, null]) expect(type('AMOUNT', 7_200, '2026-12-01', { percentage, firstMonth })).toThrow(follows);
  });
});
