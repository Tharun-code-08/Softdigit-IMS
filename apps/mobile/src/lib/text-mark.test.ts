import { describe, expect, it } from 'vitest';
import { textBytes, textMark } from './text-mark';

const receipt = (quantity: number) => JSON.stringify(['/goods-receipts', { items: [{ productId: 'p1', quantity }, { productId: 'p2', quantity: 3 }] }]);

describe('the mark of a text', () => {
  it('is the same for the same text, and another one when a single letter differs', () => {
    expect(textMark(receipt(2))).toBe(textMark(receipt(2)));
    const marks = new Set(Array.from({ length: 5000 }, (_, quantity) => textMark(receipt(quantity))));
    expect(marks.size).toBe(5000);
    expect(textMark('ab')).not.toBe(textMark('ba'));
  });

  it('never changes, as it stands on phones that an older version has written', () => {
    expect([textMark(''), textMark('GR-7'), textMark('அரிசி 5 kg')]).toEqual(['0-wvjl67o803', '4-1f0w9oe47sb', 'a-hh55fu3maw']);
  });

  it('stays short', () => {
    expect(textMark('x'.repeat(50_000)).length).toBeLessThan(20);
  });
});

describe('the size of a text', () => {
  it.each(['', 'Rice 5 kg', 'அரிசி', 'é', '₹ 1,200', '🍚 and 🧂'])('is what it takes as bytes (%s)', (text) => {
    expect(textBytes(text)).toBe(Buffer.byteLength(text, 'utf8'));
  });
});
