import { describe, expect, it } from 'vitest';
import { swapped, transferBody, transferProblem, transferWarning, type TransferFormValues, type TransferLineDraft } from './stock-transfer-form';

const line = (over: Partial<TransferLineDraft> = {}): TransferLineDraft => ({ productId: 'p1', label: 'RICE1 — Basmati', uom: 'KG', quantity: '3', available: 10, ...over });
const values = (over: Partial<TransferFormValues> = {}): TransferFormValues => ({
  fromShopId: 'a',
  toShopId: 'b',
  fromStorageLocationId: '',
  toStorageLocationId: '',
  transferDate: '2026-12-18',
  notes: '',
  lines: [line()],
  ...over,
});

describe('what must be fixed before saving, in the web’s words', () => {
  it('needs two different plants', () => {
    expect(transferProblem(values({ toShopId: '' }), '2026-12-18')).toBe('Select from and to plants');
    expect(transferProblem(values({ toShopId: 'a' }), '2026-12-18')).toBe('From and to plants must differ');
  });

  it('needs a line, a quantity above 0 and a date that is not in the future', () => {
    expect(transferProblem(values({ lines: [] }), '2026-12-18')).toBe('Add at least one line');
    expect(transferProblem(values({ lines: [line({ quantity: '0' })] }), '2026-12-18')).toMatch(/greater than 0/);
    expect(transferProblem(values({ transferDate: '2026-12-19' }), '2026-12-18')).toBe('Transfer date cannot be in the future');
  });

  it('warns, without refusing, when the phone shows less than is being sent', () => {
    const over = values({ lines: [line({ quantity: '11' })] });
    expect(transferProblem(over, '2026-12-18')).toBeNull();
    expect(transferWarning(over)).toBe('RICE1 — Basmati: this phone shows 10 KG to send.');
    expect(transferWarning(values())).toBeNull();
  });
});

describe('swapping from and to', () => {
  it('swaps the plants and their storage locations and clears the lines', () => {
    const s = swapped(values({ fromStorageLocationId: 'x', toStorageLocationId: 'y' }));
    expect(s).toMatchObject({ fromShopId: 'b', toShopId: 'a', fromStorageLocationId: 'y', toStorageLocationId: 'x', lines: [] });
  });
});

describe('the transfer sent to the server', () => {
  it('sends the plants, date and lines, and the storage locations and notes only when given', () => {
    expect(transferBody(values())).toEqual({ fromShopId: 'a', toShopId: 'b', transferDate: '2026-12-18', items: [{ productId: 'p1', quantity: 3, uom: 'KG' }] });
    expect(transferBody(values({ fromStorageLocationId: 'x', toStorageLocationId: 'y', notes: ' fragile ' }))).toMatchObject({ fromStorageLocationId: 'x', toStorageLocationId: 'y', notes: 'fragile' });
  });

  it('names the serials that leave', () => {
    expect(transferBody(values({ lines: [line({ serialised: true, serials: ['S1', 'S2', 'S3'] })] })).items[0]).toMatchObject({ serialNumbers: ['S1', 'S2', 'S3'] });
  });
});
