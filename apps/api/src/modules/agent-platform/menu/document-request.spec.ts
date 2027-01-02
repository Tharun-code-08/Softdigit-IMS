import { numberRank, parseDocumentRequest } from './document-request';

const ask = (text: string) => parseDocumentRequest(text);

describe('parseDocumentRequest', () => {
  it('a document by its number', () => {
    expect(ask('send invoice 42')).toEqual({ kind: 'invoice', number: '42', latest: false, outstanding: false });
    expect(ask('Send me PO-00017')).toEqual({ kind: 'purchase-order', number: 'PO-00017', latest: false, outstanding: false });
    expect(ask('get the sales order no. SO-12')).toEqual({ kind: 'sales-order', number: 'SO-12', latest: false, outstanding: false });
    expect(ask('share goods receipt #GR-5')).toEqual({ kind: 'goods-receipt', number: 'GR-5', latest: false, outstanding: false });
    expect(ask('send me a copy of the invoice INV-2026/18 pdf')).toEqual({ kind: 'invoice', number: 'INV-2026/18', latest: false, outstanding: false });
  });

  it('the latest one, alone or for a party', () => {
    expect(ask('send the last invoice')).toEqual({ kind: 'invoice', latest: true, outstanding: false });
    expect(ask('get latest PO')).toEqual({ kind: 'purchase-order', latest: true, outstanding: false });
    expect(ask('can you send me the last invoice for Kumar Stores please')).toEqual({ kind: 'invoice', party: 'Kumar Stores', latest: true, outstanding: false });
    expect(ask('send the sales order of Ravi Traders')).toEqual({ kind: 'sales-order', party: 'Ravi Traders', latest: false, outstanding: false });
    expect(ask('share the supplier bill from Anand Foods')).toEqual({ kind: 'supplier-bill', party: 'Anand Foods', latest: false, outstanding: false });
  });

  it('a list to pick from, and what is outstanding', () => {
    expect(ask('send invoices')).toEqual({ kind: 'invoice', latest: false, outstanding: false });
    expect(ask('send me all unpaid invoices')).toBeNull(); // "all" is not part of the grammar: left to the assistant
    expect(ask('send unpaid invoices')).toEqual({ kind: 'invoice', latest: false, outstanding: true });
    expect(ask('share outstanding invoices pdf')).toEqual({ kind: 'invoice', latest: false, outstanding: true });
  });

  it('a payment receipt is not a goods receipt', () => {
    expect(ask('send the receipt 12')?.kind).toBe('payment');
    expect(ask('send payment receipt RCPT-3')?.kind).toBe('payment');
    expect(ask('send the goods receipt 12')?.kind).toBe('goods-receipt');
    expect(ask('send grn 7')?.kind).toBe('goods-receipt');
  });

  it('needs a sending word (or pdf), so questions still go to the assistant', () => {
    for (const text of ['how many invoices are overdue?', 'invoice 42', 'last invoice', 'show me the last invoice', 'what is in PO-17', 'create an invoice', 'hello', '']) {
      expect(ask(text)).toBeNull();
    }
    expect(ask('last invoice pdf')).toEqual({ kind: 'invoice', latest: true, outstanding: false });
  });

  it('does not take a sentence, a recipient or an unknown thing for a request', () => {
    for (const text of ['send invoice to Kumar', 'send a message to Ravi', 'send stock report', 'send so many invoices today', 'send unpaid purchase orders', 'send the invoice ' + 'x'.repeat(200)]) {
      expect(ask(text)).toBeNull();
    }
  });

  it('a bare "bill" is left alone: it could be an invoice or a supplier bill', () => {
    expect(ask('send bill 42')).toBeNull();
    expect(ask('send purchase bill 42')?.kind).toBe('supplier-bill');
  });
});

describe('numberRank', () => {
  it('the same number is best, whatever the case or punctuation', () => {
    expect(numberRank('INV-00042', 'inv-00042')).toBe(0);
    expect(numberRank('PO/2026/7', 'po20267')).toBe(0);
  });
  it('the same figure with other zeros or no prefix', () => {
    expect(numberRank('INV-00042', '42')).toBe(1);
    expect(numberRank('INV-00042', 'INV-42')).toBe(1);
    expect(numberRank('INV-00042', 'inv 42')).toBe(1);
  });
  it('the same figure in a series that carries the year', () => {
    expect(numberRank('INV-2026-00042', '42')).toBe(1);
    expect(numberRank('INV-2026-00042', 'invoice 42')).toBe(1);
    expect(numberRank('INV/26-27/0042', 'INV 42')).toBe(1);
    expect(numberRank('INV-2026-00142', '42')).toBe(2);
    expect(numberRank('PO-2026-00042', 'INV-42')).toBe(3);
  });
  it('another figure is not a match, even when it contains the digits', () => {
    expect(numberRank('INV-00142', '42')).toBe(2);
    expect(numberRank('INV-00043', '42')).toBe(3);
    expect(numberRank('PO-00042', 'INV-42')).toBe(3);
  });
});
