import { describe, expect, it } from 'vitest';
import { encodePoRemarks, parsePoRemarks } from './po-document';
import {
  cameByProduct,
  deliveryTermsText,
  documentFromForm,
  effectiveTaxPercent,
  FOB_OPTIONS,
  lineAmounts,
  lineFromProduct,
  lineStockText,
  emptyPurchaseOrder,
  isEmptyPurchaseOrder,
  oneTimeSupplierProblems,
  orderTotals,
  poDateProblem,
  poLineProblems,
  orderPricesIncludeTax,
  purchaseOrderBody,
  purchaseOrderProblems,
  quantityPlaces,
  receiptRate,
  restorePoDraft,
  savedOrderTotals,
  sendProblems,
  serviceLine,
  taxPercentForLine,
  unseenLine,
  withMost,
  type PoFormValues,
  type PoLineDraft,
} from './po-form';

const product = { id: 'p1', productCode: 'RICE1', description: 'Basmati rice 1kg', uom: 'KG', category: 'Grocery', purchasePrice: 80, gstRate: 5 };

const line = (over: Partial<PoLineDraft> = {}): PoLineDraft => ({ ...lineFromProduct(product, 's1', 'k1'), ...over });

const values = (over: Partial<PoFormValues> = {}): PoFormValues => ({
  shopId: 's1',
  poDate: '2026-12-18',
  poType: 'DIRECT',
  supplier: { id: 'sup1', supplierName: 'Sri Traders' },
  oneTime: { name: '', phone: '', email: '' },
  deliveryAddress: '',
  paymentTerms: 'Net 30',
  requisitioner: 'Asha',
  department: 'Warehouse',
  shipVia: '',
  fob: '',
  shippingTerms: '',
  useManualPoNumber: false,
  poNumber: '',
  remarks: 'Deliver before Friday',
  lines: [line()],
  ...over,
});

describe('the delivery terms of an order', () => {
  it('are said in plain words, and kept as the website has them', () => {
    expect(['FOB Destination, Freight Prepaid', 'FOB Chennai', undefined].map(deliveryTermsText)).toEqual(['Yours on arrival, seller pays the freight', 'FOB Chennai', undefined]);
    expect(FOB_OPTIONS.every(({ value, label }) => value.startsWith('FOB ') && !/FOB/.test(label))).toBe(true);
  });
});

describe('the PO document stored in remarks (same format as the web)', () => {
  it('keeps the person’s text above the marker and the document fields in it', () => {
    const text = encodePoRemarks('Deliver soon', { paymentTerms: 'Net 30', lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 5 }] });
    expect(text).toBe('Deliver soon\n<!--PO_DOCUMENT:{"paymentTerms":"Net 30","lineItemTaxes":[{"lineIndex":0,"productId":"p1","taxPercent":5}]}-->');
    expect(parsePoRemarks(text)).toEqual({ humanRemarks: 'Deliver soon', document: { paymentTerms: 'Net 30', lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 5 }] } });
  });

  it('is plain text when there are no document fields, and reads plain text as remarks', () => {
    expect(encodePoRemarks(' hello ', {})).toBe('hello');
    expect(encodePoRemarks('', { fob: '' })).toBe('');
    expect(parsePoRemarks('just text')).toEqual({ humanRemarks: 'just text', document: {} });
    expect(parsePoRemarks(null)).toEqual({ humanRemarks: '', document: {} });
  });

  it('reads a marker written by the web, and survives a broken one', () => {
    const fromWeb = 'Note\n<!--PO_DOCUMENT:{"department":"IT","shipVia":"DHL — Domestic & international express"}-->';
    expect(parsePoRemarks(fromWeb).document.department).toBe('IT');
    expect(parsePoRemarks('x\n<!--PO_DOCUMENT:{not json}-->').document).toEqual({});
  });
});

describe('adding a product', () => {
  it('fills the line as the web does: the usual quantity, price and the product’s GST', () => {
    const l = lineFromProduct({ ...product, stockByShop: { s1: 4 }, plants: [{ shopId: 's1', minStockLevel: 10 }] }, 's1', 'k');
    expect(l.currentStock).toBe(4);
    expect(l.minStock).toBe(10);
    // 6 are needed to reach the minimum of 10.
    expect(l.orderQty).toBe('6');
    expect(l.rate).toBe('80');
    expect(l.taxPercent).toBe('5');
    expect(l.lineDescription).toBe('Basmati rice 1kg');
  });

  it('orders 1 when the plant is at or above its minimum, and uses the effective GST rate first', () => {
    expect(lineFromProduct({ ...product, currentStock: 50 }, 's1', 'k').orderQty).toBe('1');
    expect(lineFromProduct({ ...product, effectiveGstRate: 12 }, 's1', 'k').taxPercent).toBe('12');
  });

  it('fixes GST at 0 for a non-taxable product, whatever is typed', () => {
    const l = lineFromProduct({ ...product, taxPreference: 'NON_TAXABLE' }, 's1', 'k');
    expect(l.nonTaxable).toBe(true);
    expect(l.taxPercent).toBe('0');
    expect(effectiveTaxPercent({ ...l, taxPercent: '18' })).toBe(0);
  });

  it('leaves the rate empty when the product has no purchase price', () => {
    expect(lineFromProduct({ ...product, purchasePrice: 0 }, 's1', 'k').rate).toBe('');
  });
});

describe('a line that is filled in because it is low', () => {
  const low = line({ currentStock: 2, minStock: 10, onTheWay: 5, seen: 7 });
  it('says what is on its way, and loses what was seen once the person orders all the same', () => {
    expect([lineStockText(low), lineStockText(line({ currentStock: 2 })), lineStockText(serviceLine('k'))]).toEqual(['Stock 2 · minimum 10 · 5 on the way', 'Stock 2', null]);
    expect(unseenLine(low)).toEqual(line({ currentStock: 2, minStock: 10 }));
  });

  it('comes back out of a draft, or it could be ordered twice, and is sent as any other line', () => {
    const fresh = emptyPurchaseOrder({ shopId: 's1', today: '2027-01-02', requisitioner: 'Asha' });
    const kept = { ...fresh, lines: [low] };
    expect(restorePoDraft(JSON.parse(JSON.stringify(kept)), fresh)).toEqual(kept);
    expect(purchaseOrderBody(values({ lines: [low] }))).toEqual(purchaseOrderBody(values({ lines: [unseenLine(low)] })));
  });
});

describe('an order from a supplier’s quote', () => {
  const quoted = line({ orderQty: '8', rate: '210', rfqItemId: 'r1', most: 8 });
  it('names the request, and its line in each', () => {
    const body = purchaseOrderBody(values({ rfqId: 'rfq1', lines: [quoted] }));
    expect([body.rfqId, body.items[0].rfqItemId, body.items[0].rate]).toEqual(['rfq1', 'r1', 210]);
    const plain = purchaseOrderBody(values({ rfqId: null }));
    expect([plain, plain.items[0]].map((one) => Object.keys(one).filter((name) => name.startsWith('rfq')))).toEqual([[], []]);
  });

  it('can be for less, and not for more than is left, also when that became less', () => {
    expect(poLineProblems([quoted, { ...quoted, orderQty: '3' }])).toEqual({});
    expect(poLineProblems(withMost([quoted, { ...quoted, rfqItemId: 'r2' }], new Map([['r1', 5]])))).toEqual({ 'lines.0.orderQty': 'Only 5 can be ordered from this quote', 'lines.1.orderQty': 'Only 0 can be ordered from this quote' });
  });

  it('keeps its lines of the request in a draft, and the request itself from the page it is opened on', () => {
    const fresh = { ...emptyPurchaseOrder({ shopId: 's1', today: '2027-01-02', requisitioner: '' }), rfqId: 'rfq1', lines: [quoted] };
    const restored = restorePoDraft(JSON.parse(JSON.stringify({ ...fresh, lines: [{ ...quoted, orderQty: '3' }] })), fresh);
    expect([restored.rfqId, restored.lines]).toEqual(['rfq1', [{ ...quoted, orderQty: '3' }]]);
  });
});

describe('line amounts and totals', () => {
  it('adds GST on top of quantity × rate', () => {
    const a = lineAmounts({ orderQty: '10', rate: '80', taxPercent: '5', nonTaxable: false });
    expect(a).toEqual({ subtotal: 800, taxPercent: 5, taxAmount: 40, lineTotal: 840 });
  });

  it('works GST back out of the rate on MRP pricing', () => {
    const a = lineAmounts({ orderQty: '1', rate: '118', taxPercent: '18', nonTaxable: false }, true);
    expect(a).toEqual({ subtotal: 100, taxPercent: 18, taxAmount: 18, lineTotal: 118 });
  });

  it('treats empty or bad numbers as 0', () => {
    expect(lineAmounts({ orderQty: '', rate: 'abc', taxPercent: '', nonTaxable: false }).lineTotal).toBe(0);
  });

  it('sums the lines into subtotal, GST and gross amount', () => {
    const totals = orderTotals([line({ orderQty: '10', rate: '80', taxPercent: '5' }), line({ key: 'k2', orderQty: '2', rate: '100', taxPercent: '' })]);
    expect(totals).toEqual({ subtotal: 1000, taxTotal: 40, grandTotal: 1040 });
  });
});

describe('what must be fixed before saving', () => {
  it('needs a date that is not in the future', () => {
    expect(poDateProblem('', '2026-12-18')).toBe('Choose a date');
    expect(poDateProblem('2026-12-19', '2026-12-18')).toBe('The order date cannot be in the future');
    expect(poDateProblem('2026-12-18', '2026-12-18')).toBeNull();
  });

  it('marks each line with its own mistakes', () => {
    const wrong = (...lines: PoLineDraft[]) => poLineProblems(lines);
    expect(wrong(serviceLine('s'))).toEqual({ 'lines.0.lineDescription': expect.any(String), 'lines.0.rate': expect.any(String) });
    expect(wrong(line(), line({ orderQty: '0' }), line({ rate: '' }), line({ taxPercent: '120' }), line({ taxPercent: 'x' }))).toEqual({
      'lines.1.orderQty': 'Must be more than 0', 'lines.2.rate': 'Must be more than 0', 'lines.3.taxPercent': 'Between 0 and 100', 'lines.4.taxPercent': 'Between 0 and 100',
    });
    expect(wrong({ ...serviceLine('s'), lineDescription: 'Freight', rate: '500' })).toEqual({});
  });

  it('takes three decimals in a quantity, and four in a guest house', () => {
    const fine = (orderQty: string, places?: number) => Object.keys(poLineProblems([line({ orderQty })], places)).length === 0;
    // 1.005 times a thousand is no whole number for a computer.
    expect([fine('1.005'), fine('1.2340'), fine('1.2345'), fine('1.2345', quantityPlaces(true)), fine('1.23456', quantityPlaces(true))]).toEqual([true, true, false, true, false]);
  });

  it('names everything that is missing in the form, in the web’s words', () => {
    expect(purchaseOrderProblems(values({ shopId: '', supplier: null, lines: [], useManualPoNumber: true }), { today: '2026-12-18' })).toEqual({
      shopId: 'Choose the shop', supplier: 'Choose the supplier', poNumber: expect.stringMatching(/PO number/), lines: 'Add at least one item',
    });
    expect(purchaseOrderProblems(values(), { today: '2026-12-17' })).toEqual({ poDate: 'The order date cannot be in the future' });
    expect(purchaseOrderProblems(values(), { today: '2026-12-18' })).toEqual({});
  });

  it('asks a one-time supplier for a name and a mobile number, and an email only if it is valid', () => {
    expect(oneTimeSupplierProblems({ name: '', phone: '', email: 'nope' })).toEqual({ name: expect.any(String), phone: expect.any(String), email: expect.any(String) });
    expect(oneTimeSupplierProblems({ name: 'Ravi', phone: '12', email: '' })).toEqual({ phone: 'A mobile number has 7 to 15 digits' });
    expect(oneTimeSupplierProblems({ name: 'Ravi', phone: '+91 98765 43210', email: '' })).toEqual({});
    expect(purchaseOrderProblems(values({ poType: 'ONE_TIME', supplier: null }), { today: '2026-12-18' })).toEqual({ 'oneTime.name': expect.any(String), 'oneTime.phone': expect.any(String) });
  });

  it('needs an address to send the order to, and leaves that to the server while it is not known', () => {
    const oneTime = { name: 'Ravi', phone: '9876543210', email: '' };
    expect(sendProblems(values({ poType: 'ONE_TIME', supplier: null, oneTime }), undefined)).toEqual({ 'oneTime.email': expect.any(String) });
    expect(sendProblems(values({ poType: 'ONE_TIME', supplier: null, oneTime: { ...oneTime, email: 'r@ravi.in' } }), undefined)).toEqual({});
    expect([sendProblems(values(), undefined), sendProblems(values(), 'a@b.in'), sendProblems(values(), null), sendProblems(values(), ' ')]).toEqual([{}, {}, { supplier: expect.any(String) }, { supplier: expect.any(String) }]);
  });
});

describe('the order sent to the server', () => {
  const plant = { shopName: 'Main store', address: '12 MG Road', contactPerson: 'Meena', mobile: '9876500000', email: 'store@example.test' };

  it('sends the supplier link, the date, and the lines as the web does', () => {
    const body = purchaseOrderBody(values(), plant);
    expect(body).toMatchObject({ shopId: 's1', poDate: '2026-12-18', supplier: 'Sri Traders', supplierId: 'sup1' });
    expect(body.items).toEqual([{ productId: 'p1', lineDescription: 'Basmati rice 1kg', lineCategory: 'Grocery', orderQty: 1, rate: 80, uom: 'KG' }]);
    expect(body).not.toHaveProperty('poNumber');
  });

  it('writes the logistics, ship-to and per-line GST into the remarks for the web and the printed order', () => {
    const body = purchaseOrderBody(values({ shipVia: 'DHL — Domestic & international express' }), plant);
    const { humanRemarks, document } = parsePoRemarks(body.remarks);
    expect(humanRemarks).toBe('Deliver before Friday');
    expect(document).toMatchObject({
      requisitioner: 'Asha',
      department: 'Warehouse',
      paymentTerms: 'Net 30',
      shipVia: 'DHL — Domestic & international express',
      shipToCompany: 'Main store',
      shipToAddress: '12 MG Road',
      lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 5 }],
    });
  });

  it('uses a typed delivery address over the plant’s', () => {
    expect(documentFromForm(values({ deliveryAddress: ' Gate 3, Hosur ' }), plant).shipToAddress).toBe('Gate 3, Hosur');
  });

  it('sends a typed PO number only when asked to', () => {
    expect(purchaseOrderBody(values({ useManualPoNumber: true, poNumber: ' PO-77 ' }), plant).poNumber).toBe('PO-77');
    expect(purchaseOrderBody(values({ useManualPoNumber: false, poNumber: 'PO-77' }), plant)).not.toHaveProperty('poNumber');
  });

  it('books a one-time supplier to the One Time Supplier record with their own details', () => {
    const body = purchaseOrderBody(values({ poType: 'ONE_TIME', supplier: null, oneTime: { name: ' Ravi ', phone: '9876543210', email: '' } }), plant);
    expect(body).toMatchObject({ supplier: 'One Time Supplier', oneTimeSupplierName: 'Ravi', oneTimeSupplierPhone: '9876543210' });
    expect(body).not.toHaveProperty('supplierId');
    expect(body).not.toHaveProperty('oneTimeSupplierEmail');
  });

  it('sends a service line by its description, as a Service', () => {
    const body = purchaseOrderBody(values({ lines: [{ ...serviceLine('s'), lineDescription: ' Freight ', rate: '500', taxPercent: '18' }] }), plant);
    expect(body.items).toEqual([{ lineDescription: 'Freight', lineCategory: 'Service', orderQty: 1, rate: 500 }]);
    expect(parsePoRemarks(body.remarks).document.lineItemTaxes).toEqual([{ lineIndex: 0, lineDescription: 'Freight', taxPercent: 18 }]);
  });

  it('marks MRP pricing so the web works the GST back out of the rates', () => {
    expect(parsePoRemarks(purchaseOrderBody(values({ pricesIncludeTax: true }), plant).remarks).document.pricesIncludeTax).toBe(true);
  });
});

describe('a saved order read back (as the web shows it)', () => {
  const items = [
    { productId: 'p1', lineDescription: 'Rice', orderQty: 10, rate: 80, lineValue: 800 },
    { productId: 'p1', lineDescription: 'Rice', orderQty: 2, rate: 100, lineValue: 200 },
  ];

  it('finds each line’s GST by position first, so one product on two lines keeps two rates', () => {
    const taxes = [{ lineIndex: 0, productId: 'p1', taxPercent: 5 }, { lineIndex: 1, productId: 'p1', taxPercent: 12 }];
    expect(taxPercentForLine(taxes, items[0]!, 0)).toBe(5);
    expect(taxPercentForLine(taxes, items[1]!, 1)).toBe(12);
    // An older order keyed by product only.
    expect(taxPercentForLine([{ productId: 'p1', taxPercent: 18 }], items[1]!, 1)).toBe(18);
    expect(taxPercentForLine(undefined, items[0]!, 0)).toBe(0);
    expect(taxPercentForLine([{ lineDescription: 'Freight', taxPercent: 18 }], { lineDescription: ' Freight ' }, 0)).toBe(18);
  });

  it('adds the per-line GST on top of the subtotal', () => {
    const t = savedOrderTotals(items, { lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 5 }, { lineIndex: 1, productId: 'p1', taxPercent: 12 }] });
    expect(t.subtotal).toBe(1000);
    expect(t.taxTotal).toBeCloseTo(64, 5);
    expect(t.grossTotal).toBeCloseTo(1064, 5);
  });

  it('works the GST out of the stored values on an MRP order', () => {
    const t = savedOrderTotals([{ productId: 'p1', orderQty: 1, rate: 118, lineValue: 118 }], { pricesIncludeTax: true, lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 18 }] });
    expect(t).toMatchObject({ subtotal: 100, taxTotal: 18, grossTotal: 118 });
  });

  it('is never below the total the server holds, and reads legacy whole-order GST', () => {
    expect(savedOrderTotals(items, {}, 5000).grossTotal).toBe(5000);
    const legacy = savedOrderTotals(items, { taxPercent: 10 });
    expect(legacy.taxTotal).toBeCloseTo(100, 5);
    expect(legacy.grossTotal).toBeCloseTo(1100, 5);
  });

  it('adds a stored shipping amount', () => {
    expect(savedOrderTotals(items, { shippingAmount: 50 }).grossTotal).toBe(1050);
  });
});

describe('a draft kept on the phone by an earlier version', () => {
  const fresh = values({ lines: [], supplier: null, remarks: '', requisitioner: 'Asha' });

  it('turns the earlier form’s lines into this form’s lines instead of failing on them', () => {
    const old = {
      shopId: 's9',
      supplier: { id: 'sup1', supplierName: 'Sri Traders' },
      poDate: '2026-12-10',
      remarks: 'Urgent',
      lines: [{ key: 'p1', productId: 'p1', label: 'RICE1 — Basmati rice', uom: 'KG', quantity: '4', unitPrice: '', discount: '', gstRate: '', defaultPrice: '80' }],
      key: 'po-123',
      unconfirmed: false,
    };
    const restored = restorePoDraft(old, fresh);
    expect(restored.shopId).toBe('s9');
    expect(restored.supplier).toEqual({ id: 'sup1', supplierName: 'Sri Traders' });
    expect(restored.lines[0]).toMatchObject({ productId: 'p1', lineDescription: 'Basmati rice', orderQty: '4', rate: '80', uom: 'KG', taxPercent: '' });
    // Fields the earlier form had no place for take the fresh form's values, so nothing reads undefined.
    expect(restored.oneTime).toEqual({ name: '', phone: '', email: '' });
    expect(restored.deliveryAddress).toBe(fresh.deliveryAddress);
    expect(restored.requisitioner).toBe('Asha');
    // And the result can be saved.
    expect(() => purchaseOrderBody(restored, null)).not.toThrow();
  });

  it('keeps a draft of this form as it is', () => {
    const mine = values({ poType: 'ONE_TIME', supplier: null, oneTime: { name: 'Ravi', phone: '9876543210', email: '' }, department: 'IT', lines: [line({ taxPercent: '12' })] });
    const restored = restorePoDraft(JSON.parse(JSON.stringify(mine)), fresh);
    expect(restored).toMatchObject({ poType: 'ONE_TIME', department: 'IT', oneTime: { name: 'Ravi' } });
    expect(restored.lines[0]).toMatchObject({ taxPercent: '12', orderQty: '1', rate: '80' });
  });

  it('keeps every field that the form has today, also one of a draft made before the company had fields of its own', () => {
    const fields = emptyPurchaseOrder({ shopId: 's1', today: '2027-01-02', requisitioner: 'Asha', address: '12 MG Road' });
    const mine = { ...fields, poType: 'ONE_TIME' as const, oneTime: { name: 'Ravi', phone: '9876543210', email: '' }, useManualPoNumber: true, poNumber: 'PO-9', fob: 'FOB Origin', lines: [line({ isOtherUnit: true, uom: 'BOX' })], own: { grade: 'a' } };
    expect(restorePoDraft(JSON.parse(JSON.stringify(mine)), fields)).toEqual(mine);
    expect(restorePoDraft({ ...mine, own: undefined }, fields).own).toEqual({});
    expect([isEmptyPurchaseOrder(fields), isEmptyPurchaseOrder(mine)]).toEqual([true, false]);
    // What is typed is worth keeping before there is a supplier or a line.
    for (const more of [{ remarks: 'Call first' }, { poNumber: 'PO-9' }, { oneTime: { name: '', phone: '98765', email: '' } }, { own: { grade: 'a' } }]) expect(isEmptyPurchaseOrder({ ...fields, ...more })).toBe(false);
    expect(isEmptyPurchaseOrder({ ...fields, shopId: 's2', department: 'IT', remarks: ' ' })).toBe(true);
  });

  it('survives rubbish', () => {
    expect(restorePoDraft(null, fresh)).toBe(fresh);
    expect(restorePoDraft('x', fresh)).toBe(fresh);
    expect(restorePoDraft({ lines: ['x', null, { key: 'a' }], supplier: 'nope' }, fresh).lines).toHaveLength(1);
    expect(restorePoDraft({ supplier: 'nope' }, fresh).supplier).toBeNull();
  });
});

describe('receiving goods against an order', () => {
  it('counts a product on two lines once', () => {
    const rows = (rice: number) => [{ productId: 'p1', productCode: 'RICE1', orderedQty: 10, receivedQty: rice }, { productId: 'p2', orderedQty: 4, receivedQty: 0 }, { productId: 'p1', productCode: 'RICE1', orderedQty: 5, receivedQty: rice }];
    const figures = (rice: number) => cameByProduct(rows(rice)).map(({ productId, ordered, received, toCome }) => [productId, ordered, received, toCome]);
    expect(figures(3)).toEqual([['p1', 15, 3, 12], ['p2', 4, 0, 4]]);
    expect(figures(12)).toEqual([['p1', 15, 12, 3], ['p2', 4, 0, 4]]);
    // An older order may hold more than was ordered.
    expect(figures(17)[0]).toEqual(['p1', 15, 17, 0]);
    expect(cameByProduct([])).toEqual([]);
  });

  const mrp = (taxes: Array<{ productId: string; taxPercent: number }>) =>
    encodePoRemarks('', { pricesIncludeTax: true, lineItemTaxes: taxes.map((t, lineIndex) => ({ lineIndex, ...t })) });

  it('takes the GST out of an MRP order’s rate, as the web’s receipt does', () => {
    expect(receiptRate(mrp([{ productId: 'p1', taxPercent: 18 }]), 'p1', 118)).toBe(100);
    expect(receiptRate(mrp([{ productId: 'p1', taxPercent: 5 }]), 'p1', 1312.5)).toBe(1250);
    expect(receiptRate(mrp([{ productId: 'p1', taxPercent: 12 }]), 'p1', 100)).toBe(89.29);
  });

  it('leaves the rate alone when the order is priced without GST, has none for the line, or has no document', () => {
    expect(receiptRate(encodePoRemarks('', { lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 18 }] }), 'p1', 118)).toBe(118);
    expect(receiptRate(mrp([{ productId: 'p1', taxPercent: 0 }]), 'p1', 118)).toBe(118);
    expect(receiptRate(mrp([{ productId: 'p2', taxPercent: 18 }]), 'p1', 118)).toBe(118);
    expect(receiptRate('Deliver soon', 'p1', 118)).toBe(118);
    expect(receiptRate(null, 'p1', 118)).toBe(118);
  });

  it('says whether the order’s rates include GST', () => {
    expect(orderPricesIncludeTax(mrp([{ productId: 'p1', taxPercent: 18 }]))).toBe(true);
    expect(orderPricesIncludeTax(encodePoRemarks('x', { paymentTerms: 'Net 30' }))).toBe(false);
    expect(orderPricesIncludeTax(undefined)).toBe(false);
  });
});
