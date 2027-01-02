import { recordKindOf, recordOfTask, savedRecord } from './task-records';

/** Every type of draft the assistant can make, with what its completed steps hold. */
const DRAFTS: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
  ['purchase.create_po', {}, { 'purchase.create_po': { id: 'po', poNumber: 'PO-1' } }],
  ['purchase.confirm_po', {}, { 'purchase.confirm_po': { id: 'po', poNumber: 'PO-1', status: 'CONFIRMED' } }],
  ['sales.create_so', {}, { 'sales.create_so': { id: 'so', soNumber: 'SO-1', status: 'DRAFT' } }],
  ['sales.confirm_so', {}, { 'sales.confirm_so': { id: 'so', soNumber: 'SO-1', status: 'CONFIRMED' } }],
  ['purchase.create_gr', {}, { 'purchase.create_gr': { id: 'gr', grNumber: 'GR-1', status: 'DRAFT' } }],
  ['purchase.receive_po', {}, { 'purchase.create_gr': { id: 'gr', grNumber: 'GR-1', status: 'DRAFT' } }],
  ['purchase.post_gr', {}, { 'purchase.post_gr': { id: 'gr', grNumber: 'GR-1', status: 'POSTED' } }],
  ['sales.create_invoice', {}, { 'sales.create_invoice': { id: 'inv', invoiceNumber: 'INV-1' } }],
  ['inventory.create_stock_transfer', {}, { 'inventory.create_stock_transfer': { id: 'st', transferNumber: 'ST-1' } }],
  ['inventory.post_stock_transfer', {}, { 'inventory.post_stock_transfer': { id: 'st', transferNumber: 'ST-1', status: 'POSTED' } }],
  ['inventory.write_off', {}, { 'inventory.write_off': { id: 'dm', damageNumber: 'DM-1' } }],
  ['inventory.create_goods_issue', {}, { 'inventory.create_goods_issue': { id: 'gi', giNumber: 'GI-1' } }],
  ['catalog.create_product', {}, { 'catalog.create_product': { id: 'p', productCode: 'SKU-1' } }],
  ['catalog.update_product', {}, { 'catalog.update_product': { id: 'p', productCode: 'SKU-1' } }],
  ['catalog.remove_product', {}, {}],
  ['partner.create_supplier', {}, { 'partner.create_supplier': { id: 's', supplierCode: 'SUP-1' } }],
  ['partner.update_supplier', {}, { 'partner.update_supplier': { id: 's', supplierCode: 'SUP-1' } }],
  ['partner.create_customer', {}, { 'partner.create_customer': { id: 'c', customerCode: 'CUS-1' } }],
  ['partner.update_customer', {}, { 'partner.update_customer': { id: 'c', customerCode: 'CUS-1' } }],
  ['payments.record_customer_payment', { invoiceId: 'inv' }, { 'payments.record_customer_payment': { id: 'pay', invoice: { invoiceNumber: 'INV-1' } } }],
  ['payments.record_supplier_payment', { supplierBillId: 'bill' }, { 'payments.record_supplier_payment': { id: 'pay', supplierBill: { billNumber: 'SB-1' } } }],
  ['collections.payment_request', { invoiceId: 'inv' }, { 'collections.payment_request': { id: 'request', invoiceNumber: 'INV-1', status: 'OPEN' } }],
  ['reading.po', {}, { 'reading.create_po': { id: 'po', poNumber: 'PO-1' } }],
  ['reading.gr', {}, { 'reading.create_gr': { id: 'gr', grNumber: 'GR-1', status: 'DRAFT' } }],
  ['reading.add_products', {}, {}],
  ['reading.so', {}, { 'reading.create_so': { id: 'so', soNumber: 'SO-1' } }],
  ['reading.quotation', {}, { 'reading.create_quotation': { id: 'q', quoteNumber: 'QT-1' } }],
  ['reading.stocktake', {}, { 'reading.create_stocktake': { id: 'count', sessionNumber: 'CNT-1' }, 'reading.submit_stocktake': { sessionNumber: 'CNT-1' } }],
  ['reading.opening_stock', {}, {}],
  ['reading.price_change', {}, {}],
  ['reading.customer_return', {}, { 'reading.create_customer_return': { id: 'cr', returnNumber: 'CR-1' } }],
  ['reading.delivery_note', {}, { 'reading.create_delivery_note': { id: 'dn', dnNumber: 'DN-1' } }],
  ['reading.supplier_return', {}, { 'reading.create_supplier_return': { id: 'sr', returnNumber: 'SR-1' } }],
  ['reading.supplier_bill', {}, { 'reading.receive_goods': { id: 'gr' }, 'reading.create_supplier_bill': { id: 'bill', billNumber: 'SB-1' } }],
  ['reading.goods_issue', {}, { 'reading.create_goods_issue': { id: 'gi', giNumber: 'GI-1' } }],
  ['reading.gi_return', {}, { 'reading.create_gi_return': { id: 'ret' } }],
];

describe('the kind of record a draft is for', () => {
  it('is known before it is approved, and is the kind its record has', () => {
    for (const [type, payload, results] of DRAFTS) {
      const kind = type === 'reading.gi_return' ? null : recordOfTask(type, payload, results)!.kind;
      expect([type, recordKindOf(type)]).toEqual([type, kind]);
    }
    for (const type of ['import.file', 'constructor']) expect(recordKindOf(type)).toBeNull();
  });
});

describe('the record a finished draft opens', () => {
  it.each(DRAFTS)('has one for %s', (type, payload, results) => {
    const record = recordOfTask(type, payload, results);
    expect(record).toEqual({ kind: expect.any(String), id: record!.id, number: record!.number, nextStep: record!.nextStep });
  });

  it('opens the record that was made or paid, not the last thing that ran', () => {
    const of = (type: string) => {
      const [, payload, results] = DRAFTS.find(([name]) => name === type)!;
      return recordOfTask(type, payload, results);
    };
    expect(of('payments.record_customer_payment')).toEqual({ kind: 'invoice', id: 'inv', number: 'INV-1', nextStep: null });
    expect(of('collections.payment_request')).toEqual({ kind: 'invoice', id: 'inv', number: 'INV-1', nextStep: null });
    expect(of('payments.record_supplier_payment')).toEqual({ kind: 'supplier-bill', id: 'bill', number: 'SB-1', nextStep: null });
    expect(of('reading.stocktake')).toEqual({ kind: 'stock-count', id: 'count', number: 'CNT-1', nextStep: null });
    expect(of('reading.supplier_bill')).toEqual({ kind: 'supplier-bill', id: 'bill', number: 'SB-1', nextStep: null });
    for (const type of ['reading.add_products', 'reading.opening_stock', 'reading.price_change', 'catalog.remove_product']) {
      expect(of(type)).toEqual({ kind: 'product-list', id: null, number: null, nextStep: null });
    }
  });

  it('names the next step while the record is still ready for it', () => {
    const step = (type: string, result: Record<string, unknown>) => recordOfTask(type, {}, { [type]: result })?.nextStep;
    expect(step('sales.create_so', { id: 'so', status: 'DRAFT' })).toBe('CONFIRM_ORDER');
    expect(step('purchase.create_po', { id: 'po', status: 'DRAFT' })).toBe('CONFIRM_ORDER');
    expect(step('purchase.create_po', { id: 'po', status: 'CONFIRMED' })).toBeNull();
    expect(step('purchase.confirm_po', { id: 'po', status: 'CONFIRMED' })).toBeNull();
    expect(recordOfTask('reading.po', {}, { 'reading.create_po': { id: 'po', poNumber: 'PO-1' } })?.nextStep).toBe('CONFIRM_ORDER');
    expect(step('sales.create_so', { id: 'so', status: 'CONFIRMED' })).toBeNull();
    expect(step('sales.confirm_so', { id: 'so', status: 'CONFIRMED' })).toBe('INVOICE_ORDER');
    expect(step('sales.confirm_so', { id: 'so' })).toBeNull();
    expect(step('purchase.create_gr', { id: 'gr', status: 'DRAFT' })).toBe('POST_TO_STOCK');
    expect(step('inventory.create_stock_transfer', { id: 'st' })).toBe('POST_TRANSFER');
    expect(step('sales.create_invoice', { id: 'inv', status: 'ISSUED' })).toBe('SHARE_PDF');
  });

  it('opens the one goods issue an unused stock return came back from, and none when there are several', () => {
    const results = { 'reading.create_gi_return': { id: 'ret' } };
    expect(recordOfTask('reading.gi_return', {}, results, [{ id: 'gi', giNumber: 'GI-1' }])).toEqual({ kind: 'goods-issue', id: 'gi', number: 'GI-1', nextStep: null });
    expect(recordOfTask('reading.gi_return', {}, results, [{ id: 'a', giNumber: 'GI-1' }, { id: 'b', giNumber: 'GI-2' }])).toEqual({ kind: 'goods-issue', id: null, number: null, nextStep: null });
  });

  it('has none for an import, an unknown type, or a result that names nothing', () => {
    expect(recordOfTask('data_import.confirm', {}, { 'data_import.confirm': { id: 'job' } })).toBeNull();
    expect(recordOfTask('constructor', {}, {})).toBeNull();
    expect(recordOfTask('purchase.create_po', {}, {})).toBeNull();
  });

  it('reads back only a record it could have saved', () => {
    expect(savedRecord({ kind: 'invoice', id: 'i', number: null, nextStep: null })).toEqual({ kind: 'invoice', id: 'i', number: null, nextStep: null });
    expect(savedRecord(undefined)).toBeNull();
    expect(savedRecord({ id: 'i' })).toBeNull();
  });
});
