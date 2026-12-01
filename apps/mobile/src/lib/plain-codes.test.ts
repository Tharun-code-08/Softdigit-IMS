import { describe, expect, it } from 'vitest';
import { plainCodes } from './format';

describe('plainCodes', () => {
  it('turns codes in a sentence into plain words and leaves the rest alone', () => {
    expect(plainCodes('Approved: GOODS_RECEIPT')).toBe('Approved: goods receipt');
    expect(plainCodes('GR-E2E-DAY6 was approved')).toBe('GR-E2E-DAY6 was approved');
    expect(plainCodes('PO PO-00012 needs a look')).toBe('PO PO-00012 needs a look');
    expect(plainCodes(null)).toBe('');
  });
});
