import { documentOfTask } from './task-documents';

describe('documentOfTask', () => {
  it('a purchase order made either way is its PDF, named by its number', () => {
    for (const type of ['reading.po', 'purchase.create_po']) {
      expect(documentOfTask(type, { id: 'po-1', poNumber: 'PO-00042', totalValue: 5000 })).toEqual({ kind: 'purchase-order', id: 'po-1', filename: 'Purchase order PO-00042.pdf', caption: 'Purchase order PO-00042' });
    }
  });

  it('without a number it is still the document, with a plain name', () => {
    expect(documentOfTask('reading.po', { id: 'po-1' })).toEqual({ kind: 'purchase-order', id: 'po-1', filename: 'Purchase order.pdf', caption: 'Purchase order' });
    expect(documentOfTask('reading.po', { id: 'po-1', poNumber: 42 })).toMatchObject({ filename: 'Purchase order.pdf' });
  });

  it('a task that makes nothing to send, or a result that is not a record, sends no document', () => {
    for (const type of ['reading.products', 'catalog.create_product', 'payments.record_customer_payment', 'reading.so', '', 'constructor']) {
      expect(documentOfTask(type, { id: 'x', poNumber: 'P' })).toBeNull();
    }
    for (const result of [null, undefined, 'PO-1', 42, [], {}, { id: '' }, { id: 7 }, { poNumber: 'PO-1' }]) {
      expect(documentOfTask('reading.po', result)).toBeNull();
    }
  });
});
