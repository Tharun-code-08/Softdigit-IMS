import { parseItemLines } from './item-lines';

const one = (text: string) => parseItemLines(text).lines;

describe('parseItemLines: the two shapes the form teaches', () => {
  it('name, quantity, rate', () => {
    expect(one('Basmati rice 5kg, 10 bags, 380')).toEqual([{ name: 'Basmati rice 5kg', quantity: 10, unit: 'bags', rate: 380, code: null }]);
    expect(one('Sugar,50,42.5')).toEqual([{ name: 'Sugar', quantity: 50, unit: null, rate: 42.5, code: null }]);
    expect(one('Tea | 12 kg | ₹ 310')).toEqual([{ name: 'Tea', quantity: 12, unit: 'kg', rate: 310, code: null }]);
    expect(one('Tata salt\t20\trs. 24/-')).toEqual([{ name: 'Tata salt', quantity: 20, unit: null, rate: 24, code: null }]);
  });

  it('name, quantity, with no rate: the product’s own buying price is used later', () => {
    expect(one('Parle-G 100g, 24 pkt')).toEqual([{ name: 'Parle-G 100g', quantity: 24, unit: 'pkt', rate: null, code: null }]);
  });

  it('name x quantity, optionally @ rate', () => {
    expect(one('Basmati rice 5kg x 10 bags @ 380')).toMatchObject({ 0: { name: 'Basmati rice 5kg', quantity: 10, unit: 'bags', rate: 380 } });
    expect(one('Sugar 50kg x 3')).toEqual([{ name: 'Sugar 50kg', quantity: 3, unit: null, rate: null, code: null }]);
    expect(one('Oil 1L × 12 at 140')).toEqual([{ name: 'Oil 1L', quantity: 12, unit: null, rate: 140, code: null }]);
    expect(one('Rice x10')[0]).toMatchObject({ name: 'Rice', quantity: 10 });
  });

  it('units are lower-cased and lose a trailing dot', () => {
    expect(one('Eggs, 30 Pcs.')[0]).toMatchObject({ unit: 'pcs' });
  });
});

describe('parseItemLines: never guesses', () => {
  it('a name alone is kept whole with no quantity', () => {
    expect(one('Basmati rice 5kg')).toEqual([{ name: 'Basmati rice 5kg', quantity: null, unit: null, rate: null, code: null }]);
  });

  it('a trailing number is not taken for a quantity: "Rice 5kg 10" is a name, not 10 of Rice 5kg', () => {
    expect(one('Rice 5kg 10')).toEqual([{ name: 'Rice 5kg 10', quantity: null, unit: null, rate: null, code: null }]);
    expect(one('10 bags rice')[0]).toMatchObject({ name: '10 bags rice', quantity: null });
  });

  it('an x inside a word is not a times sign', () => {
    expect(one('Max 5')).toEqual([{ name: 'Max 5', quantity: null, unit: null, rate: null, code: null }]);
    expect(one('Wax candles')[0]).toMatchObject({ name: 'Wax candles', quantity: null });
  });

  it('a name with a comma in it is not split into figures', () => {
    expect(one('Rice, basmati')).toEqual([{ name: 'Rice, basmati', quantity: null, unit: null, rate: null, code: null }]);
    expect(one('Sugar, 50, abc')).toEqual([{ name: 'Sugar, 50, abc', quantity: null, unit: null, rate: null, code: null }]);
    expect(one('A, 1, 2, 3')[0]).toMatchObject({ name: 'A, 1, 2, 3', quantity: null });
  });
});

describe('parseItemLines: lines and limits', () => {
  it('one item per line, bullets and numbering ignored, blank lines skipped', () => {
    const text = '1. Rice, 10, 380\n- Sugar x 5\n\n• Tea\r\n3) Salt, 2';
    expect(one(text).map((l) => [l.name, l.quantity])).toEqual([['Rice', 10], ['Sugar', 5], ['Tea', null], ['Salt', 2]]);
  });

  it('a decimal quantity at the start of a name is not numbering', () => {
    expect(one('1.5kg Atta')[0]).toMatchObject({ name: '1.5kg Atta' });
  });

  it('cuts the list at the limit and says so', () => {
    const text = Array.from({ length: 5 }, (_, i) => `Item ${i}, 1`).join('\n');
    const out = parseItemLines(text, 3);
    expect(out.lines).toHaveLength(3);
    expect(out.truncated).toBe(true);
    expect(parseItemLines(text, 5).truncated).toBe(false);
  });

  it('is not fooled by what is not text', () => {
    for (const v of [undefined, null, 5, {}, []]) expect(parseItemLines(v)).toEqual({ lines: [], truncated: false });
    expect(parseItemLines('   \n  \n')).toEqual({ lines: [], truncated: false });
  });

  it('keeps a name to 200 characters and tidies spaces', () => {
    expect(one(`  Rice    5kg  `)[0]!.name).toBe('Rice 5kg');
    expect(one('x'.repeat(300))[0]!.name).toHaveLength(200);
  });
});
