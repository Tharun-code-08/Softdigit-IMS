import { documentOfTask, followUpOfTask } from './task-documents';

describe('documentOfTask', () => {
  it('a purchase order made either way is its PDF, named by its number', () => {
    for (const type of ['reading.po', 'purchase.create_po']) {
      expect(documentOfTask(type, { id: 'po-1', poNumber: 'PO-00042', totalValue: 5000, status: 'DRAFT' })).toEqual({ kind: 'purchase-order', id: 'po-1', filename: 'Purchase order PO-00042.pdf', caption: 'Purchase order PO-00042', followUp: { id: 'p:po-1', title: '✔ Confirm order', prompt: 'Confirm the order now?' } });
    }
  });

  it('a purchase order is offered its confirmation while a draft, and its receiving once confirmed; never the other way round', () => {
    expect(documentOfTask('reading.po', { id: 'po-1', poNumber: 'PO-1', status: 'CONFIRMED' })).not.toHaveProperty('followUp');
    expect(documentOfTask('purchase.confirm_po', { id: 'po-1', poNumber: 'PO-1', status: 'CONFIRMED' })).toMatchObject({ kind: 'purchase-order', followUp: { id: 'r:po-1', title: '📦 Receive goods', prompt: 'Have the goods arrived?' } });
    expect(documentOfTask('purchase.confirm_po', { id: 'po-1', poNumber: 'PO-1', status: 'DRAFT' })).not.toHaveProperty('followUp');
    expect(documentOfTask('purchase.confirm_po', { id: 'po-1', poNumber: 'PO-1' })).not.toHaveProperty('followUp');
  });

  it('a sales order made either way is its PDF, named by its number', () => {
    for (const type of ['reading.so', 'sales.create_so']) {
      expect(documentOfTask(type, { id: 'so-1', soNumber: 'SO-00007', totalValue: 5000, status: 'DRAFT' })).toEqual({ kind: 'sales-order', id: 'so-1', filename: 'Sales order SO-00007.pdf', caption: 'Sales order SO-00007', followUp: { id: 'c:so-1', title: '✔ Confirm order', prompt: 'Confirm the order now?' } });
    }
    // Confirmed already (or any other state): no Confirm button; an invoice is offered only for a confirmed order.
    expect(documentOfTask('sales.create_so', { id: 'so-1', soNumber: 'SO-7', status: 'CONFIRMED' })).not.toHaveProperty('followUp');
    expect(documentOfTask('sales.confirm_so', { id: 'so-1', soNumber: 'SO-7', status: 'CONFIRMED' })).toMatchObject({ kind: 'sales-order', followUp: { id: 'i:so-1', title: '🧾 Invoice it' } });
    expect(documentOfTask('sales.confirm_so', { id: 'so-1', soNumber: 'SO-7' })).not.toHaveProperty('followUp');
    expect(documentOfTask('sales.confirm_so', { id: 'so-1', soNumber: 'SO-7', status: 'CANCELLED' })).not.toHaveProperty('followUp');
  });

  it('without a number it is still the document, with a plain name', () => {
    expect(documentOfTask('reading.po', { id: 'po-1' })).toMatchObject({ kind: 'purchase-order', id: 'po-1', filename: 'Purchase order.pdf', caption: 'Purchase order' });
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
        followUp: { id: 'g:3f0c2a5e-1111-4222-8333-444455556666', title: '📦 Post to stock', prompt: 'Put these goods into stock now?' },
      });
    }
  });

  it('a receipt that is not a draft, or one that was just posted, offers no button', () => {
    expect(documentOfTask('purchase.receive_po', { id: 'gr-1', grNumber: 'GR-1', status: 'POSTED' })).not.toHaveProperty('followUp');
    expect(documentOfTask('purchase.post_gr', { id: 'gr-1', grNumber: 'GR-1', status: 'POSTED' })).toMatchObject({ kind: 'goods-receipt', filename: 'Goods receipt GR-1.pdf' });
    expect(documentOfTask('purchase.post_gr', { id: 'gr-1', grNumber: 'GR-1', status: 'POSTED' })).not.toHaveProperty('followUp');
  });

  it('an issued invoice is its PDF, named by its number, with no next step', () => {
    expect(documentOfTask('sales.create_invoice', { id: 'inv-1', invoiceNumber: 'INV-00042', totalValue: 450, status: 'ISSUED' })).toEqual({ kind: 'invoice', id: 'inv-1', filename: 'Invoice INV-00042.pdf', caption: 'Invoice INV-00042' });
  });
});

describe('followUpOfTask', () => {
  it('a stock transfer saved as a draft is offered its posting, by its id', () => {
    expect(followUpOfTask('inventory.create_stock_transfer', { id: 'st-1', transferNumber: 'ST-1', status: 'DRAFT' })).toEqual({ id: 't:st-1', title: '🔄 Post transfer', prompt: 'Move the stock now?' });
    expect(followUpOfTask('inventory.create_stock_transfer', { id: 'st-1', transferNumber: 'ST-1' })).toMatchObject({ id: 't:st-1' });
  });

  it('not for a transfer that is not a draft, a result without an id, a task that has no next step, or a name on the prototype', () => {
    expect(followUpOfTask('inventory.create_stock_transfer', { id: 'st-1', status: 'POSTED' })).toBeNull();
    expect(followUpOfTask('inventory.create_stock_transfer', { status: 'DRAFT' })).toBeNull();
    expect(followUpOfTask('inventory.create_stock_transfer', { id: '' })).toBeNull();
    expect(followUpOfTask('inventory.create_stock_transfer', null)).toBeNull();
    expect(followUpOfTask('inventory.create_stock_transfer', 'st-1')).toBeNull();
    for (const type of ['inventory.write_off', 'reading.po', 'constructor', '']) expect(followUpOfTask(type, { id: 'x', status: 'DRAFT' })).toBeNull();
  });
});
