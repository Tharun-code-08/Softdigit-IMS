import { describe, expect, it } from 'vitest';
import { encodePoRemarks } from './po-document';
import { cameByProduct, inOrderedUnit, savedSizes } from './po-receipt-units';
import { mapPoFormToCreatePayload } from './payload-mappers';

const po = {
  items: [
    { id: 'l1', productId: 'p1', currentStock: 0, minStock: 0, suggestedQty: 0, orderQty: 24, rate: 50, lineValue: 1200, entryUom: 'BOX', entryFactor: 12, entryQuantity: 2, entryRate: 600 },
    { id: 'l2', productId: 'p2', currentStock: 0, minStock: 0, suggestedQty: 0, orderQty: 5, rate: 40, lineValue: 200, entryUom: null },
  ],
};

describe('what has come of an order', () => {
  it('counts a product on two lines once', () => {
    const rows = (rice: number, left: [number, number]) => [
      { productId: 'p1', productCode: 'RICE1', orderedQty: 10, receivedQty: rice, remainingQty: left[0] },
      { productId: 'p2', orderedQty: 4, receivedQty: 0, remainingQty: 4 },
      { productId: 'p1', productCode: 'RICE1', orderedQty: 5.1236, receivedQty: rice, remainingQty: left[1] },
    ];
    const figures = (rice: number, left: [number, number]) => cameByProduct(rows(rice, left)).map(({ productId, orderedQty, receivedQty, remainingQty }) => [productId, orderedQty, receivedQty, remainingQty]);
    expect(figures(3, [7, 5.1236])).toEqual([['p1', 15.1236, 3, 12.1236], ['p2', 4, 0, 4]]);
    expect(figures(12, [0, 3.1236])).toEqual([['p1', 15.1236, 12, 3.1236], ['p2', 4, 0, 4]]);
    expect(cameByProduct([])).toEqual([]);
  });
});

describe('PO lines in units (B3.1b-2)', () => {
  it('knows how many a box held, on the receipt first and then on the order', () => {
    const line = (entryFactor: number | string) => ({ productId: 'p1', entryUom: 'box', entryFactor });
    expect(savedSizes('p1', undefined, po.items)).toEqual([{ code: 'BOX', factor: 12 }]);
    expect(savedSizes('p1', [line('10')], po.items)).toEqual([{ code: 'BOX', factor: 10 }]);
    expect(savedSizes('p1', [line(10), line(6)])).toEqual([]);
    expect(savedSizes('p2', po.items)).toEqual([]);
  });

  it('starts a receipt in the unit the PO was ordered in, when what is left is whole units of it', () => {
    expect(inOrderedUnit(po, 'p1', 24)).toEqual({ quantity: 2, uom: 'BOX', purchaseRate: 600 });
    expect(inOrderedUnit(po, 'p1', 12)).toEqual({ quantity: 1, uom: 'BOX', purchaseRate: 600 });
    // 18 pieces left is a box and a half: received in pieces at the piece rate.
    expect(inOrderedUnit(po, 'p1', 18)).toEqual({ quantity: 18, uom: '', purchaseRate: 50 });
    expect(inOrderedUnit(po, 'p2', 5)).toEqual({ quantity: 5, uom: '', purchaseRate: 40 });
    expect(inOrderedUnit(undefined, 'p9', 3)).toEqual({ quantity: 3, uom: '', purchaseRate: 0 });
  });

  // The chat and WhatsApp cost the same on the server: common/purchasing/receipt-rate.spec.ts.
  it.each([
    [118, 18, 100],
    [100, 18, 84.75],
    [99.99, 5, 95.23],
    [40, 0, 40],
  ])('receives %d with %d%% GST in it at %d', (rate, taxPercent, cost) => {
    const inclusive = { items: [{ ...po.items[1], rate }], remarks: encodePoRemarks('', { pricesIncludeTax: true, lineItemTaxes: [{ productId: 'p2', taxPercent }] }) };
    expect(inOrderedUnit(inclusive, 'p2', 5).purchaseRate).toBe(cost);
  });

  it('takes the GST off the price of a box when whole boxes are received', () => {
    const inclusive = { items: [po.items[0]], remarks: encodePoRemarks('', { pricesIncludeTax: true, lineItemTaxes: [{ productId: 'p1', taxPercent: 18 }] }) };
    expect(inOrderedUnit(inclusive, 'p1', 24)).toEqual({ quantity: 2, uom: 'BOX', purchaseRate: 508.47 });
  });

  it('sends the unit of a product line, and none for a service line or the stock unit left empty', () => {
    const payload = mapPoFormToCreatePayload({
      values: {
        poDate: '2026-11-24',
        supplier: 'Box supplier',
        items: [
          { productId: 'p1', orderQty: 2, rate: 600, uom: 'BOX' },
          { productId: 'p2', orderQty: 5, rate: 40, uom: '' },
          { lineDescription: 'Freight', orderQty: 1, rate: 300, uom: 'BOX' },
        ],
      } as never,
      resolvedShopId: 's1',
      sourceType: 'DIRECT',
    });
    expect(payload.items.map((i) => i.uom)).toEqual(['BOX', undefined, undefined]);
  });
});
