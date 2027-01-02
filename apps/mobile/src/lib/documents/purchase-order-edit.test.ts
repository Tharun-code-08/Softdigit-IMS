import { describe, expect, it } from 'vitest';
import { asSent } from '@/lib/as-sent';
import { hasChanges, withTyped } from '@/lib/kit/form-values';
import { encodePoRemarks, parsePoRemarks, type PoDocumentMeta } from '@/lib/po-document';
import { lineFromProduct, savedOrderTotals, type PoEntry } from '@/lib/po-form';
import { isServiceLine, PO_ALIKE, PO_SAME, purchaseOrderEntry, purchaseOrderPatch, type SavedOrder, type SavedOrderLine } from './purchase-order-edit';

const rice: SavedOrderLine = { id: 'l1', productId: 'p1', lineDescription: 'Basmati rice', lineCategory: 'Grocery', currentStock: 4, minStock: 10, orderQty: 24, rate: 50, entryUom: 'BOX', entryQuantity: 2, entryRate: 600, product: { productCode: 'RICE1', description: 'Basmati rice 1kg' } };
const freight: SavedOrderLine = { id: 'l2', productId: 'svc', lineDescription: 'Freight', lineCategory: 'Service', currentStock: 0, minStock: 0, orderQty: 1, rate: 500, product: { productCode: 'SVC-MAIN', description: 'Service line (PO)' } };
const DOCUMENT: PoDocumentMeta = {
  paymentTerms: 'Net 30', shippingAmount: 150, buyerCompanyName: 'Anand Stores', shipToCompany: 'Main store', shipToAddress: '12 MG Road', contactPhone: '98765 00000', pricesIncludeTax: true,
  lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 5 }, { lineIndex: 1, lineDescription: 'Freight', taxPercent: 18 }],
};
const order = (more: Partial<SavedOrder> = {}, document = DOCUMENT): SavedOrder => ({
  poDate: '2026-12-18T00:00:00.000Z', shopId: 'main', supplier: 'Sri Traders', supplierId: 'sup1', oneTimeSupplierName: null, oneTimeSupplierPhone: null, oneTimeSupplierEmail: null,
  remarks: encodePoRemarks('Deliver before Friday', document), items: [rice, freight], ...more,
});

/** Types something into the form of the order, and answers what is sent. */
function change(po: SavedOrder, more: Partial<PoEntry> | ((now: PoEntry) => Partial<PoEntry>), plant: Parameters<typeof purchaseOrderPatch>[3] = null) {
  const opened = purchaseOrderEntry(po, {});
  const typed = withTyped(opened, {}, typeof more === 'function' ? more(opened) : more, PO_SAME);
  return purchaseOrderPatch(po, typed, { ...opened, ...typed }, plant);
}
const withLine = (at: number, more: object) => ({ lines }: PoEntry): Partial<PoEntry> => ({ lines: lines.map((line, index) => (index === at ? { ...line, ...more } : line)) });

describe('a saved purchase order in the form', () => {
  it('shows what was ordered, in the unit it was ordered in', () => {
    const { lines, poDate, paymentTerms, remarks, pricesIncludeTax } = purchaseOrderEntry(order(), {});
    expect({ poDate, paymentTerms, remarks, pricesIncludeTax }).toEqual({ poDate: '2026-12-18', paymentTerms: 'Net 30', remarks: 'Deliver before Friday', pricesIncludeTax: true });
    expect(lines[0]).toMatchObject({ productId: 'p1', orderQty: '2', uom: 'BOX', isOtherUnit: true, rate: '600', taxPercent: '5', label: 'RICE1 — Basmati rice 1kg' });
    expect(lines[1]).toMatchObject({ lineDescription: 'Freight', label: 'Service line', taxPercent: '18' });
    expect(lines[1]).not.toHaveProperty('productId');
  });

  it('shows a line in the unit of its product when it was ordered in that, and a service without one', () => {
    const plain: SavedOrderLine = { ...rice, entryUom: null, entryQuantity: null, entryRate: null, product: { ...rice.product!, uom: 'PCS' } };
    const service: SavedOrderLine = { ...freight, product: { ...freight.product!, uom: 'EA' } };
    const po = order({ items: [plain, service, { ...rice, product: plain.product }] });
    const { lines } = purchaseOrderEntry(po, {});
    expect(lines.map(({ orderQty, uom, isOtherUnit }) => [orderQty, uom, isOtherUnit])).toEqual([['24', 'PCS', undefined], ['1', '', undefined], ['2', 'BOX', true]]);
    // An order of a server that does not say the unit holds the same.
    expect(change(po, () => ({ lines: purchaseOrderEntry(order({ items: [{ ...plain, product: rice.product }, service, rice] }), {}).lines }))).toEqual({});
  });

  it('takes a line for a service only when it is booked against no real product', () => {
    expect(isServiceLine({ lineCategory: 'Service', product: { productCode: 'REPAIR', description: 'Repair of a phone' } })).toBe(false);
    expect(isServiceLine({ lineCategory: 'Service', product: { productCode: 'SVC-MAIN', description: 'Renamed by somebody' } })).toBe(true);
    expect(isServiceLine({ lineCategory: null, product: undefined })).toBe(false);
  });

  it('gives each line the GST that an older order has for the whole of it', () => {
    const old = order({}, { taxPercent: 12 });
    expect(purchaseOrderEntry(old, {}).lines.map(({ taxPercent }) => taxPercent)).toEqual(['12', '12']);
    const { remarks, items } = change(old, withLine(0, { rate: '700' }));
    const { document } = parsePoRemarks(remarks);
    expect(document.taxPercent).toBeUndefined();
    expect(savedOrderTotals(items ?? [], document).taxTotal).toBeCloseTo((1400 + 500) * 0.12, 5);
  });
});

describe('what a change of a purchase order sends', () => {
  it('is nothing when nothing was changed, also with new ids and another order of the lines', () => {
    expect(change(order(), {})).toEqual({});
    expect(change(order(), ({ lines }) => ({ lines: [...lines].reverse().map((line) => ({ ...line, key: `new-${line.key}` })) }))).toEqual({});
  });

  it('is only the day when only the day is another one', () => {
    expect(change(order(), { poDate: '2026-12-17' })).toEqual({ poDate: '2026-12-17' });
  });

  it('keeps what the form has no field for', () => {
    const { remarks, ...rest } = change(order(), { remarks: 'Call first', department: 'IT' });
    expect(rest).toEqual({});
    expect(parsePoRemarks(remarks)).toEqual({ humanRemarks: 'Call first', document: { ...DOCUMENT, department: 'IT' } });
  });

  it('takes that from the order as it is now, also when somebody has changed it since', () => {
    const opened = purchaseOrderEntry(order(), {});
    const now = order({}, { ...DOCUMENT, shippingAmount: 200, buyerCompanyName: 'Anand Traders' });
    const { remarks } = purchaseOrderPatch(now, { department: 'IT' }, { ...opened, department: 'IT' }, null);
    expect(parsePoRemarks(remarks).document).toEqual({ ...DOCUMENT, shippingAmount: 200, buyerCompanyName: 'Anand Traders', department: 'IT' });
  });

  it('sends all lines and their GST when one is another one: 2 BOX stay 2 BOX, and a service has no product', () => {
    const { items, remarks, ...rest } = change(order(), withLine(1, { rate: '650' }));
    expect(rest).toEqual({});
    expect(items).toEqual([
      { productId: 'p1', lineDescription: 'Basmati rice', lineCategory: 'Grocery', orderQty: 2, rate: 600, uom: 'BOX' },
      { lineDescription: 'Freight', lineCategory: 'Service', orderQty: 1, rate: 650 },
    ]);
    expect(parsePoRemarks(remarks).document).toEqual(DOCUMENT);
  });

  it('keeps the GST at the right line when one is taken out', () => {
    const { remarks } = change(order(), ({ lines }) => ({ lines: lines.slice(1) }));
    expect(parsePoRemarks(remarks).document).toMatchObject({ shippingAmount: 150, lineItemTaxes: [{ lineIndex: 0, lineDescription: 'Freight', taxPercent: 18 }] });
  });

  it('says of an order from a quote which line of the request each is for, and sends its boxes each time', () => {
    const quoted = order({ rfqId: 'rfq1', items: [{ ...rice, rfqItemId: 'r1' }, { ...rice, id: 'l3', rfqItemId: 'r2', entryQuantity: 1, orderQty: 12 }] });
    expect(purchaseOrderEntry(quoted, {}).lines.map(({ rfqItemId }) => rfqItemId)).toEqual(['r1', 'r2']);
    const { items } = change(quoted, ({ lines }) => ({ lines: lines.slice(1) }));
    expect(items).toEqual([expect.objectContaining({ productId: 'p1', rfqItemId: 'r2', orderQty: 1, uom: 'BOX' })]);
    // The server would compare the 24 pieces with the 2 boxes that were asked for.
    expect(change(quoted, { poDate: '2026-12-17' }).items?.map(({ orderQty, rfqItemId }) => [orderQty, rfqItemId])).toEqual([[2, 'r1'], [1, 'r2']]);
    expect(change(order({ rfqId: 'rfq1', items: [{ ...rice, entryUom: null, rfqItemId: 'r1' }] }), { poDate: '2026-12-17' })).toEqual({ poDate: '2026-12-17' });
  });

  it('leaves a GST amount for the whole order alone until a line gets its own', () => {
    const old = order({}, { taxAmount: 90 });
    expect(parsePoRemarks(change(old, withLine(0, { rate: '700' })).remarks).document).toEqual({ taxAmount: 90 });
    const { document } = parsePoRemarks(change(old, withLine(0, { taxPercent: '5' })).remarks);
    expect([document.taxAmount, document.lineItemTaxes?.[0]]).toEqual([undefined, { lineIndex: 0, productId: 'p1', taxPercent: 5 }]);
  });

  it('takes the details of another plant, and none of the old one', () => {
    const moved = change(order(), { shopId: 'town', deliveryAddress: 'Gate 3' }, { shopName: 'Town shop', address: '1 Park Street', mobile: null });
    expect(moved.shopId).toBe('town');
    const { document } = parsePoRemarks(moved.remarks);
    expect(document).toMatchObject({ shipToCompany: 'Town shop', shipToAddress: 'Gate 3', shippingAmount: 150 });
    expect(document).not.toHaveProperty('contactPhone');
    expect(parsePoRemarks(change(order(), { shopId: 'town' }).remarks).document).not.toHaveProperty('shipToCompany');
  });

  it('changes the supplier, and ends a one-time one', () => {
    expect(change(order(), { supplier: { id: 'sup2', supplierName: 'Kumar' } })).toEqual({ supplier: 'Kumar', supplierId: 'sup2' });
    const oneTime = { name: 'Ravi', phone: '98765 43210', email: '' };
    expect(change(order(), { poType: 'ONE_TIME', supplier: null, oneTime })).toEqual({ supplier: 'One Time Supplier', oneTimeSupplierName: 'Ravi', oneTimeSupplierPhone: '98765 43210', oneTimeSupplierEmail: null });
    const once = order({ supplier: 'One Time Supplier', supplierId: 'once', oneTimeSupplierName: 'Ravi', oneTimeSupplierPhone: '98765 43210' });
    expect(purchaseOrderEntry(once, {})).toMatchObject({ poType: 'ONE_TIME', supplier: null, oneTime });
    expect(change(once, { poType: 'DIRECT', supplier: { id: 'sup2', supplierName: 'Kumar' } })).toEqual({ supplier: 'Kumar', supplierId: 'sup2', oneTimeSupplierName: null });
  });
});

describe('a line that is typed or was sent', () => {
  const opened = purchaseOrderEntry(order({ items: [{ ...rice, entryUom: null }] }), {});
  const typeQuantity = (orderQty: string) => withTyped(opened, {}, withLine(0, { orderQty })(opened), PO_SAME);

  it('keeps each letter on the way to a number', () => {
    expect(opened.lines[0].orderQty).toBe('24');
    for (const typed of ['24.', '24.0', '24.05', '']) expect(typeQuantity(typed).lines?.[0].orderQty).toBe(typed);
    expect(hasChanges(typeQuantity('24'))).toBe(false);
  });

  it('is known again once it is saved, however the server writes it', () => {
    const added = lineFromProduct({ id: 'p2', productCode: 'DAL1', description: 'Dal', uom: 'KG', category: 'Grocery', purchasePrice: 90, gstRate: 5 }, 'main', 'new');
    const sent: PoEntry = { ...opened, remarks: 'Call first ', lines: [{ ...opened.lines[0], orderQty: '24.50' }, added] };
    const now = purchaseOrderEntry(order({
      remarks: encodePoRemarks('Call first', { ...DOCUMENT, lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 5 }, { lineIndex: 1, productId: 'p2', taxPercent: 5 }] }),
      items: [{ ...rice, id: 'n1', entryUom: null, orderQty: 24.5 }, { ...rice, id: 'n2', productId: 'p2', lineDescription: 'Dal', entryUom: null, orderQty: 1, rate: 90, product: { productCode: 'DAL1', description: 'Dal' } }],
    }), {});
    expect(asSent(now, sent, PO_ALIKE)).toMatchObject({ remarks: 'Call first ', lines: sent.lines });
    expect(asSent(now, { ...sent, lines: [added] }, PO_ALIKE).lines).toBe(now.lines);
  });
});
