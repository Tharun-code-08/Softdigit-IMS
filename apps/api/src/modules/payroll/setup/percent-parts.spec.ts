import { assertPercentage } from './percent-parts';

type Part = Parameters<typeof assertPercentage>[0];
type Base = NonNullable<Parameters<typeof assertPercentage>[1]>;

const rent: Part = { id: 'rent', type: 'EARNING', kind: 'HOUSE_RENT', calc: 'PERCENT' };
const basic: Base = { id: 'basic', type: 'EARNING', calc: 'FIXED', isActive: true };
const unused = { percentLines: 0, asBase: [] };
const refusal = (field: string, message: string) => expect.objectContaining({ status: 400, response: { message, details: { field } } });

describe('a pay part that is a percentage of another one', () => {
  it('is an earning with a kind, of another earning that is an amount and in use', () => {
    for (const id of ['rent', null]) expect(() => assertPercentage({ ...rent, id }, basic, unused)).not.toThrow();
    expect(() => assertPercentage({ ...rent, type: 'DEDUCTION', kind: 'UNION' }, basic, unused)).toThrow(refusal('calc', 'A deduction is always an amount.'));
    expect(() => assertPercentage({ ...rent, kind: null }, basic, unused)).toThrow(refusal('calc', 'Say what this part is before you make it a percentage.'));
    for (const base of [null, { ...basic, type: 'DEDUCTION' }, { ...basic, calc: 'PERCENT' }, { ...basic, isActive: false }, { ...basic, id: 'rent' }] as const) {
      expect(() => assertPercentage(rent, base, unused)).toThrow(refusal('percentOfId', 'Choose another earning that is an amount.'));
    }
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
});
