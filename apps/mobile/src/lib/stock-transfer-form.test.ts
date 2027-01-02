import { describe, expect, it } from 'vitest';
import { restoredValues } from '@/lib/kit/form-values';
import { emptyTransfer, isEmptyTransfer, sentFrom, swapped, transferBody, transferProblems, transferWarning, withHeld, withProduct, type TransferFormValues, type TransferLineDraft } from './stock-transfer-form';

const TODAY = '2026-12-18';
const line = (over: Partial<TransferLineDraft> = {}): TransferLineDraft => ({ productId: 'p1', label: 'RICE1 — Basmati', uom: 'KG', quantity: '3', available: 10, ...over });
const values = (over: Partial<TransferFormValues> = {}): TransferFormValues => ({ ...emptyTransfer('a', TODAY), toShopId: 'b', lines: [line()], ...over });
const problems = (over: Partial<TransferFormValues> = {}) => transferProblems(values(over), TODAY);

describe('what must be fixed before saving', () => {
  it('needs two different shops', () => {
    expect(problems({ fromShopId: '', toShopId: '' })).toEqual({ fromShopId: 'Choose the shop it leaves', toShopId: 'Choose the shop it goes to' });
    expect(problems({ toShopId: 'a' })).toEqual({ toShopId: 'Choose another shop than the one it leaves' });
  });

  it('needs a line, a quantity above 0 and a date that is not in the future', () => {
    expect(problems()).toEqual({});
    expect(problems({ lines: [] })).toEqual({ lines: 'Add at least one line' });
    expect(problems({ lines: [line(), line({ productId: 'p2', quantity: '0' })] })).toEqual({ 'lines.1.quantity': 'Enter a quantity greater than 0' });
    expect(problems({ transferDate: '2026-12-19' })).toEqual({ transferDate: 'Transfer date cannot be in the future' });
  });

  it('asks for the serial numbers that leave', () => {
    expect(problems({ lines: [line({ serialised: true, serials: ['S1'] })] })).toEqual({ 'lines.0.serialNumbers': 'RICE1 — Basmati: scan 3 serials (1 so far).' });
  });

  it('warns, without refusing, when the phone shows less than is being sent', () => {
    const over = values({ lines: [line({ quantity: '11' })] });
    expect(transferProblems(over, TODAY)).toEqual({});
    expect(transferWarning(over)).toBe('RICE1 — Basmati: this phone shows 10 KG to send.');
    expect(transferWarning(values())).toBeNull();
    // What the phone does not know is no shortage.
    expect(transferWarning(values({ lines: [line({ available: null })] }))).toBeNull();
  });
});

describe('choosing the shops', () => {
  it('swaps them and their storage locations and clears the lines', () => {
    const s = swapped(values({ fromStorageLocationId: 'x', toStorageLocationId: 'y' }));
    expect(s).toMatchObject({ fromShopId: 'b', toShopId: 'a', fromStorageLocationId: 'y', toStorageLocationId: 'x', lines: [] });
  });

  it('drops what was chosen from the shop before', () => {
    const from = values({ fromStorageLocationId: 'x', toStorageLocationId: 'y' });
    expect(sentFrom(from, 'c')).toEqual({ fromShopId: 'c', fromStorageLocationId: '', toShopId: 'b', toStorageLocationId: 'y', lines: [] });
    expect(sentFrom(from, 'b')).toMatchObject({ fromShopId: 'b', toShopId: '', toStorageLocationId: '' });
  });
});

describe('the form', () => {
  it('adds one more of a product that is on it already', () => {
    const rice = { productId: 'p1', label: 'RICE1 — Basmati', uom: 'KG', available: 10 };
    const once = withProduct([], rice);
    expect(once).toEqual([{ ...rice, quantity: '1', serials: [] }]);
    expect(withProduct(once, rice)[0]!.quantity).toBe('2');
  });

  it('moves the pieces of a box that is scanned: two boxes of 12 are 24', () => {
    const pen = { productId: 'pen', label: 'PEN — Blue pen', uom: 'PCS', available: null };
    const twice = withProduct(withProduct([], pen, 12), pen, 12);
    expect(transferBody(values({ lines: twice })).items).toEqual([{ productId: 'pen', quantity: 24, uom: 'PCS' }]);
  });

  it('warns by what is known of a scanned product later, and changes no figure that is there', () => {
    const scanned = [line({ quantity: '11', available: null }), line({ productId: 'p2', available: 5 })];
    const lines = withHeld(scanned, () => 10);
    expect(lines.map(({ available }) => available)).toEqual([10, 5]);
    expect(transferWarning(values({ lines }))).toBe('RICE1 — Basmati: this phone shows 10 KG to send.');
    expect(withHeld(scanned, () => null)).toEqual(scanned);
  });

  it('is worth keeping once there is a line or a note, and comes back from an older draft', () => {
    expect([isEmptyTransfer(emptyTransfer('a', TODAY)), isEmptyTransfer(values()), isEmptyTransfer(values({ lines: [], notes: 'x' }))]).toEqual([true, false, false]);
    const older = { ...values(), fromStorageLocationId: undefined };
    expect(restoredValues(emptyTransfer('', TODAY), older)).toEqual(values());
  });
});

describe('the transfer sent to the server', () => {
  it('sends the shops, date and lines, and the storage locations and notes only when given', () => {
    expect(transferBody(values())).toEqual({ fromShopId: 'a', toShopId: 'b', transferDate: TODAY, items: [{ productId: 'p1', quantity: 3, uom: 'KG' }] });
    expect(transferBody(values({ fromStorageLocationId: 'x', toStorageLocationId: 'y', notes: ' fragile ' }))).toMatchObject({ fromStorageLocationId: 'x', toStorageLocationId: 'y', notes: 'fragile' });
  });

  it('names the serials that leave', () => {
    expect(transferBody(values({ lines: [line({ serialised: true, serials: ['S1', 'S2', 'S3'] })] })).items[0]).toMatchObject({ serialNumbers: ['S1', 'S2', 'S3'] });
  });
});
