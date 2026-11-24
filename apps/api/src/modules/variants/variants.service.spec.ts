import { combinations, valueCode } from './variants.service';

describe('variants (B3.2a)', () => {
  it('makes every combination, in order', () => {
    expect(combinations([['S', 'M'], ['Red', 'Blue']])).toEqual([
      ['S', 'Red'],
      ['S', 'Blue'],
      ['M', 'Red'],
      ['M', 'Blue'],
    ]);
    expect(combinations([['S']])).toEqual([['S']]);
    expect(combinations([['S', 'M'], []])).toEqual([]);
  });

  it("codes a value for SKUs: as given, else its letters and digits", () => {
    expect(valueCode({ value: 'Red' })).toBe('RED');
    expect(valueCode({ value: 'X-Large' })).toBe('XLARGE');
    expect(valueCode({ value: 'Navy blue', code: 'nv' })).toBe('NV');
    expect(valueCode({ value: '!!' })).toBe('V');
  });
});
