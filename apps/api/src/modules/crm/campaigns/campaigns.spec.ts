import { BadRequestException } from '@nestjs/common';
import { costOf, refusalOf, valuesFor } from './campaign-words';
import { readSegment } from './segment-definition';

describe('campaign words', () => {
  it('fills only what the program knows, in one line', () => {
    expect(valuesFor(['name', 'Shop'], { name: 'Asha\n Traders', shop: 'T Nagar' })).toEqual(['Asha Traders', 'T Nagar']);
    expect(valuesFor(['company', 'link'], { company: 'Murugan', link: 'https://x.test/a' })).toEqual(['Murugan', 'https://x.test/a']);
    expect(valuesFor([], { name: 'Asha', shop: 'T Nagar' })).toEqual([]);
    expect(valuesFor(['name', 'order number'], { name: 'Asha', shop: 'T Nagar' })).toBeNull();
    // Meta refuses an empty blank.
    expect(valuesFor(['name'], { name: ' ', shop: 'x' })).toEqual(['-']);
  });

  it('works out the cost without losing a part, and rounds it up', () => {
    expect(costOf(3, 0.1)).toBe('0.30');
    expect(costOf(1000, '0.7846')).toBe('784.60');
    expect(costOf(1, 0.0011)).toBe('0.01');
    expect(costOf(5, null)).toBeNull();
  });

  it('knows whom a refusal is about', () => {
    expect([131050, 131049, 131026, 130472].map(refusalOf)).toEqual(['stopped', 'person', 'person', 'person']);
    expect([undefined, 100, 133010].map(refusalOf)).toEqual(['unknown', 'unknown', 'unknown']);
    expect([130429, 131056].map(refusalOf)).toEqual(['slower', 'slower']);
    expect([131048, 131042, 132015, 190].map(refusalOf)).toEqual(['campaign', 'campaign', 'campaign', 'campaign']);
  });
});

describe('a group of customers', () => {
  it('of open leads may be everybody, and reads no field that can be hidden', () => {
    expect(readSegment({ of: 'leads', all: [] })).toEqual({ of: 'leads', all: [] });
    expect(readSegment({ of: 'leads', all: [{ kind: 'added', days: 30 }] })).toEqual({ of: 'leads', all: [{ kind: 'added', days: 30, not: false }] });
    for (const wrong of [{ of: 'people', all: [] }, { of: 'leads', all: [{ kind: 'budget', atLeast: 1 }] }, { of: 'leads', all: [{ kind: 'bought', days: 90 }] }, { of: 'leads', all: [{ kind: 'source', anyOf: ["x' OR 1=1"] }] }]) expect(() => readSegment(wrong)).toThrow(BadRequestException);
  });
  it('takes only conditions from the list', () => {
    expect(readSegment({ all: [{ kind: 'bought', days: 90 }] })).toEqual({ all: [{ kind: 'bought', category: '', days: 90, not: false }] });
    for (const wrong of [{}, { all: [] }, { all: [{ kind: 'sql', text: 'true' }] }, { all: [{ kind: 'bought', days: 0 }] }, { all: [{ kind: 'field', key: "x' OR 1=1", anyOf: ['a'] }] }, { all: [{ kind: 'city', anyOf: [] }] }, { all: [{ kind: 'spent', atLeast: 1, days: 1 }], more: 1 }]) {
      expect(() => readSegment(wrong)).toThrow(BadRequestException);
    }
  });
});
