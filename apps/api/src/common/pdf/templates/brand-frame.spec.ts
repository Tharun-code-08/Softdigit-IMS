import type { DocumentLayoutViewModel } from './document-layout.template';
import type { PurchaseOrderPdfViewModel } from './purchase-order.template';

const company = 'R & S <Stores>';
const line = '1, A & B Street';

const invoice: DocumentLayoutViewModel = {
  documentTitle: 'TAX INVOICE', documentNumber: 'INV-1', documentDate: '1 Dec 2026', companyName: company, companyLines: [line],
  partyLabel: 'Bill To', partyName: 'Customer', partyLines: [], metaRows: [], lines: [], showExtraColumn: false, extraColumnHeader: '',
  totals: [], padRowCount: 0,
};
const order: PurchaseOrderPdfViewModel = {
  poNumber: 'PO-1', poDate: '1 Dec 2026', buyerName: company, buyerLines: [line], supplierTitle: 'Supplier', supplierLines: [],
  deliveryLines: [], deliveryDate: '', paymentTerms: '', requestedBy: '', department: '', lines: [], padRowCount: 0,
  specialInstructions: 'Pack & label', totalNet: '0', delivery: '0', taxTotal: '0', grandTotal: '0',
};

type Document = 'invoice' | 'order';

/** Both documents in this order, as in a server that has printed nothing yet. */
function printed(first: Document, second: Document): Record<Document, string> {
  const pages = {} as Record<Document, string>;
  jest.isolateModules(() => {
    const { buildDocumentLayoutHtml } = require('./document-layout.template') as typeof import('./document-layout.template');
    const { buildPurchaseOrderHtml } = require('./purchase-order.template') as typeof import('./purchase-order.template');
    const print = { invoice: () => buildDocumentLayoutHtml(invoice), order: () => buildPurchaseOrderHtml(order) };
    for (const document of [first, second]) pages[document] = print[document]();
  });
  return pages;
}

describe('the header that all documents share', () => {
  it.each<[Document, Document]>([['invoice', 'order'], ['order', 'invoice']])('is the same whichever comes first: %s, then %s', (first, second) => {
    const pages = printed(first, second);
    for (const html of [pages.invoice, pages.order]) {
      expect(html).toContain('<div class="co-name">R &amp; S &lt;Stores&gt;</div>');
      expect(html).toContain('1, A &amp; B Street');
      expect(html).not.toContain('&amp;amp;');
    }
    expect(pages.order).toContain('Pack &amp; label');
  });
});
