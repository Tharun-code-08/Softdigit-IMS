import { documentOfTask } from './task-documents';

describe('documentOfTask', () => {
  it('a purchase order made either way is its PDF, named by its number', () => {
    for (const type of ['reading.po', 'purchase.create_po']) {
      expect(documentOfTask(type, { id: 'po-1', poNumber: 'PO-00042', totalValue: 5000 })).toEqual({ kind: 'purchase-order', id: 'po-1', filename: 'Purchase order PO-00042.pdf', caption: 'Purchase order PO-00042' });
    }
  });

  it('a sales order made either way is its PDF, named by its number', () => {
    for (const type of ['reading.so', 'sales.create_so']) {
      expect(documentOfTask(type, { id: 'so-1', soNumber: 'SO-00007', totalValue: 5000 })).toEqual({ kind: 'sales-order', id: 'so-1', filename: 'Sales order SO-00007.pdf', caption: 'Sales order SO-00007' });
    }
  });

  it('without a number it is still the document, with a plain name', () => {
    expect(documentOfTask('reading.po', { id: 'po-1' })).toEqual({ kind: 'purchase-order', id: 'po-1', filename: 'Purchase order.pdf', caption: 'Purchase order' });
    expect(documentOfTask('reading.po', { id: 'po-1', poNumber: 42 })).toMatchObject({ filename: 'Purchase order.pdf' });
  });

  it('a task that makes nothing to send, or a result that is not a record, sends no document', () => {
    for (const type of ['reading.products', 'catalog.create_product', 'payments.record_customer_payment', 'reading.quotation', '', 'constructor']) {
      expect(documentOfTask(type, { id: 'x', poNumber: 'P' })).toBeNull();
    }
    for (const result of [null, undefined, 'PO-1', 42, [], {}, { id: '' }, { id: 7 }, { poNumber: 'PO-1' }]) {
      expect(documentOfTask('reading.po', result)).toBeNull();
    }
  });

  it('a goods receipt that was just drafted is its PDF with a Post to stock button for that receipt', () => {
    for (const type of ['purchase.receive_po', 'purchase.create_gr']) {
      expect(documentOfTask(type, { id: '3f0c2a5e-1111-4222-8333-444455556666', grNumber: 'GR-00007', status: 'DRAFT' })).toEqual({
        kind: 'goods-receipt',
        id: '3f0c2a5e-1111-4222-8333-444455556666',
        filename: 'Goods receipt GR-00007.pdf',
        caption: 'Goods receipt GR-00007',
        followUp: { id: 'g:3f0c2a5e-1111-4222-8333-444455556666', title: '📦 Post to stock' },
      });
    }
  });

  it('a receipt that is not a draft, or one that was just posted, offers no button', () => {
    expect(documentOfTask('purchase.receive_po', { id: 'gr-1', grNumber: 'GR-1', status: 'POSTED' })).not.toHaveProperty('followUp');
    expect(documentOfTask('purchase.post_gr', { id: 'gr-1', grNumber: 'GR-1', status: 'POSTED' })).toMatchObject({ kind: 'goods-receipt', filename: 'Goods receipt GR-1.pdf' });
    expect(documentOfTask('purchase.post_gr', { id: 'gr-1', grNumber: 'GR-1', status: 'POSTED' })).not.toHaveProperty('followUp');
  });
});
