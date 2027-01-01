import { describe, expect, it } from 'vitest';
import { restoredValues } from '@/lib/kit/form-values';
import { addReturned, backAgain, emptyNoBill, isEmptyNoBill, noBillBody, noBillProblems, withReturning, type NoBillForm } from './return-without-bill';

const TODAY = '2027-01-02';
const rice = { id: 'p1', productCode: 'RICE', description: 'Rice', uom: 'KG', sellingPrice: 50 };
const phone = { id: 'p2', productCode: 'PH', description: 'Phone', uom: 'PCS', sellingPrice: null, isSerialised: true };
const ravi = { id: 'c1', customerName: 'Ravi Stores', customerCode: 'C-1', shopId: 'town', shopName: 'Town shop' };
const filled = (more: Partial<NoBillForm> = {}): NoBillForm => ({ ...emptyNoBill('main'), ...withReturning(ravi), lines: addReturned([], rice, true), ...more });

describe('a return without a bill', () => {
  it('comes back to the shop of the customer, at the price the product sells for', () => {
    expect(noBillBody(filled(), TODAY)).toEqual({ customerId: 'c1', shopId: 'town', returnDate: TODAY, reason: undefined, items: [{ productId: 'p1', quantity: 1, unitPrice: 50, uom: 'KG', condition: 'SELLABLE' }] });
    expect(addReturned(filled().lines, rice, true)).toMatchObject([{ productId: 'p1', quantity: '2' }]);
  });

  it('marks everything that is missing at once, and sends nothing', () => {
    expect(noBillProblems(emptyNoBill(''))).toEqual({ shopId: 'Choose the shop', customer: 'Choose the customer', lines: 'Add at least one returned product' });
    const [line] = filled().lines;
    const wrong = filled({ lines: [{ ...line, quantity: '0', unitPrice: ' ' }] });
    expect(Object.keys(noBillProblems(wrong))).toEqual(['lines.0.quantity', 'lines.0.unitPrice']);
    expect(noBillBody(wrong, TODAY)).toBeNull();
  });

  it('asks for the serial numbers before it is saved, and not before its credit is worked out', () => {
    const form = filled({ lines: addReturned([], phone, true) });
    expect(Object.keys(noBillProblems(form))).toEqual(['lines.0.serialNumbers']);
    expect(noBillBody(form, TODAY)?.items[0]).toMatchObject({ unitPrice: 0, serialNumbers: [] });
    expect(noBillProblems(filled({ lines: addReturned([], phone, false) }))).toEqual({});
  });

  it('puts a line back to its place, unless its product is there again', () => {
    const [first, second] = addReturned(filled().lines, phone, false);
    expect(backAgain([second], first, 0)).toEqual([first, second]);
    expect(backAgain([second], second, 0)).toEqual([second]);
  });

  it('comes back from an unfinished save of an older version of the app', () => {
    const shown = { shopId: 'town', customer: { ...ravi, phone: '98400', isActive: true }, reason: 'Broken', lines: filled().lines };
    expect(restoredValues(emptyNoBill('main'), shown)).toEqual(shown);
    expect([isEmptyNoBill(emptyNoBill('main')), isEmptyNoBill(filled({ lines: [] })), isEmptyNoBill(filled({ customer: null }))]).toEqual([true, false, false]);
  });
});
