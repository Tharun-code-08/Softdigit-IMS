import { describe, expect, it } from 'vitest';
import { paymentQuery, toReceipt, toSupplierPayment } from './payment-record';

const receiptRow = {
  id: 'r1', receiptNumber: 'RCPT-0012', receiptDate: '2027-01-03', amount: '1500.00', currency: 'INR', method: 'UPI', reference: null, shopId: 's1', paymentEntryId: null, reversedAt: null,
  customer: { id: 'c1', customerCode: 'C-1', customerName: 'Anand Stores' }, walkInName: null, invoice: { id: 'i1', invoiceNumber: 'INV-0044', totalValue: '1500.00' },
};

describe('a receipt', () => {
  it('is read from the list, with who paid and for what', () => {
    expect(toReceipt(receiptRow)).toMatchObject({ number: 'RCPT-0012', date: '2027-01-03', amount: 1500, party: { id: 'c1', name: 'Anand Stores' }, bill: { id: 'i1', number: 'INV-0044' }, reversedAt: null, isCounterSale: false });
  });

  it('is read from the list of an older server, which does not say who paid', () => {
    const { customer: _customer, walkInName: _walkInName, currency: _currency, ...older } = receiptRow;
    expect(toReceipt(older)).toMatchObject({ party: null, currency: null, bill: { number: 'INV-0044' } });
  });

  it('is read on its own page, where the customer stands with the bill', () => {
    const { customer, ...own } = receiptRow;
    const page = {
      ...own, remarks: 'By phone', reversedAt: '2027-01-04T05:00:00Z', reversedById: 'u1', reversalReason: 'Entered twice', updatedAt: '2027-01-04T05:00:00Z', shop: { shopName: 'Main' },
      invoice: { id: 'i1', invoiceNumber: 'INV-0044', status: 'ISSUED', fromTill: false, posShiftId: null, walkInName: null, customer: { ...customer, email: 'a@anand.in' } },
    };
    expect(toReceipt(page)).toMatchObject({ party: { name: 'Anand Stores', email: 'a@anand.in' }, bill: { status: 'ISSUED' }, shopName: 'Main', remarks: 'By phone', reversedById: 'u1', reversalReason: 'Entered twice', updatedAt: '2027-01-04T05:00:00Z' });
  });

  it('knows a walk-in buyer by their own name, and a sale of the till', () => {
    const invoice = { id: 'i1', invoiceNumber: 'INV-1', customer: { id: 'w', customerCode: 'WALK-IN', customerName: 'Walk-in customer' }, walkInName: 'Meena', walkInPhone: '98400 12345' };
    expect(toReceipt({ id: 'r1', invoice })).toMatchObject({ party: { name: 'Meena' }, isWalkIn: true, walkInPhone: '98400 12345', isCounterSale: false });
    expect([toReceipt({ invoice: { ...invoice, fromTill: true } }).isCounterSale, toReceipt({ invoice: { ...invoice, posShiftId: 'p1' } }).isCounterSale]).toEqual([true, true]);
  });
});

describe('a supplier payment', () => {
  const bill = { id: 'b1', billNumber: 'SB-7', status: 'PAID', currency: 'USD', supplier: { id: 's1', supplierName: 'Kumar Traders', email: 'k@kumar.in', bankAccountNumber: '000111' } };

  it('is read from the list and on its own page', () => {
    const row = { id: 'p1', paymentNumber: 'SPAY-3', paymentDate: '2027-01-02', amount: '20.5', currency: null, supplier: { id: 'one', supplierName: 'One Time Supplier' }, oneTimeSupplierName: 'Murugan', supplierBill: { id: 'b1', billNumber: 'SB-7', currency: 'USD' } };
    expect(toSupplierPayment(row)).toMatchObject({ number: 'SPAY-3', date: '2027-01-02', amount: 20.5, currency: 'USD', party: { id: 'one', name: 'Murugan' }, bill: { number: 'SB-7' } });
    expect(toSupplierPayment({ id: 'p1', supplierBill: bill })).toMatchObject({ party: { name: 'Kumar Traders', email: 'k@kumar.in' }, bill: { status: 'PAID' } });
  });

  it('carries nothing of the supplier’s bank', () => {
    expect(JSON.stringify(toSupplierPayment({ id: 'p1', supplierBill: bill }))).not.toContain('000111');
  });
});

describe('what a list asks for', () => {
  const filters = { search: 'anand', shopId: 's1', partyId: 'c1', from: '2027-01-01', to: '2027-01-31' };

  it('names the party as the route does', () => {
    expect(paymentQuery('customer', filters, true)).toEqual({ search: 'anand', shop_id: 's1', customer_id: 'c1', date_from: '2027-01-01', date_to: '2027-01-31' });
    expect(paymentQuery('supplier', { partyId: 's9' }, true)).toMatchObject({ supplier_id: 's9', include_reversed: 'true' });
  });

  it('sends an older server nothing that it refuses', () => {
    expect([paymentQuery('customer', filters, false), paymentQuery('supplier', filters, false)]).toEqual([{}, { include_reversed: 'true' }]);
  });
});
