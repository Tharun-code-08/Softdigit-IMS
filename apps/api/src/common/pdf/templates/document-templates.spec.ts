import * as Handlebars from 'handlebars';
import { brandBottom, brandFrame, labelLines } from './brand-frame';
import { buildCommercialInvoiceHtml, type CommercialInvoiceData } from './commercial-invoice.template';
import { buildDocumentLayoutHtml, type DocumentLayoutViewModel } from './document-layout.template';
import { buildGstSalesDocumentHtml, type GstSalesDocumentViewModel } from './gst-sales-document.template';
import { buildPurchaseOrderHtml, type PurchaseOrderPdfViewModel } from './purchase-order.template';

const company = ['12, Anna Salai, Teynampet, Chennai 600018', 'Phone: +91 44 4000 1234', 'GSTIN: 33ABCDE1234F1Z5'];

const invoice: GstSalesDocumentViewModel = {
  documentTitle: 'TAX INVOICE', documentNumber: 'INV-1', documentDate: '26 Nov 2026', isInterState: false,
  companyName: 'Ravi & Sons', companyLines: company, brandingLogoUrl: 'data:image/png;base64,AAA', brandingInitials: 'RS',
  partyName: 'Meena <Traders>', partyLines: ['45, Gandhi Road'],
  lines: [{ description: 'Sugar 1kg', hsnSac: '1701', qty: '2', unitPrice: '₹45.00', cgstPercent: '0', cgstAmount: '₹0.00', sgstPercent: '0', sgstAmount: '₹0.00', igstPercent: '0', igstAmount: '₹0.00', amount: '₹90.00' }],
  padRowCount: 2, subtotal: '₹90.00', cgstTotal: '₹0.00', sgstTotal: '₹0.00', cgstRateLabel: 'CGST', sgstRateLabel: 'SGST', totalDue: '₹90.00',
  totalInWords: 'Ninety Only', termsAndConditions: 'Payment is due within 15 days.', footerNote: 'Thank you.',
};

describe('document PDF templates (house format)', () => {
  it('labels address and contact lines the way the format does', () => {
    expect(labelLines(['12, Anna Salai', 'Chennai, Tamil Nadu 600018', 'Tel: +91 44 4000', 'a@b.in', 'www.ravi.in', 'GSTIN: 33ABC'])).toEqual([
      { label: 'Street', value: '12, Anna Salai' },
      { label: 'City, State, PIN', value: 'Chennai, Tamil Nadu 600018' },
      { label: 'Phone', value: '+91 44 4000' },
      { label: 'Email', value: 'a@b.in' },
      { label: 'Website', value: 'www.ravi.in' },
      { label: 'GSTIN', value: '33ABC' },
    ]);
  });

  it('labels a lone address line "Address": it may be the street or only the city', () => {
    expect(labelLines(['Bengaluru, Karnataka, India', 'Tel: +91 98450'])).toEqual([
      { label: 'Address', value: 'Bengaluru, Karnataka, India' },
      { label: 'Phone', value: '+91 98450' },
    ]);
  });

  it('lays out company details two to a row: address and tax details left, contacts right', () => {
    const frame = brandFrame({ companyName: 'Ravi', companyLines: [...company, ' '], title: 'Sales Order' });
    expect(frame.detailRows).toEqual([
      [{ label: 'Address', value: company[0] }, { label: 'Phone', value: '+91 44 4000 1234' }],
      [{ label: 'GSTIN', value: '33ABCDE1234F1Z5' }, { label: '', value: '' }],
    ]);
    expect(frame.title).toBe('Sales Order');
    expect(frame.watermarkUrl).toBeNull();
  });

  it('puts the payment line level with TOTAL, under the comments', () => {
    const bottom = brandBottom({ comments: 'x', terms: 'Payment is due within 15 days.', totals: [{ label: 'Subtotal', value: '1' }, { label: 'Tax', value: '1' }, { label: 'TOTAL', value: '2', grand: true }] });
    expect(bottom).toMatchObject({ commentSpan: 2, termsRow: 3, hasTerms: true });
    expect(bottom.totals.map((t) => t.row)).toEqual([1, 2, 3]);
    expect(brandBottom({ totals: [{ label: 'TOTAL', value: '2', grand: true }] })).toMatchObject({ commentSpan: 1, hasTerms: false });
  });

  it('renders an invoice in the house format with the company logo, details and totals', () => {
    const html = buildGstSalesDocumentHtml(invoice);
    expect(html).toContain('<div class="title">TAX INVOICE</div>');
    expect(html).toContain('<div class="co-name">Ravi &amp; Sons</div>');
    expect(html).toContain('<span class="k">Phone:</span>+91 44 4000 1234');
    expect(html).toContain('<img src="data:image/png;base64,AAA" alt="Ravi &amp; Sons logo" />');
    expect(html).toContain('Bill To:');
    expect(html).toContain('Invoice Number:');
    expect(html).toContain('Comments or Special Instructions:');
    expect(html).toContain('<div class="tk grand" style="grid-row: 4">TOTAL</div><div class="tv grand" style="grid-row: 4">₹90.00</div>');
    expect(html).toContain('<td class="k">Address:</td><td class="v">45, Gandhi Road</td>');
    expect(html).toContain('Payment is due within 15 days.\nThank you.');
    expect(html).toContain('Generated with SoftdigitIMS');
    expect(html).toContain("font-family: 'SF Pro Text'");
  });

  it('escapes text once: "&" prints as "&", and markup in names is not rendered', () => {
    const html = buildGstSalesDocumentHtml(invoice);
    expect(html).toContain('Ravi &amp; Sons');
    expect(html).not.toContain('&amp;amp;');
    expect(html).toContain('Meena &lt;Traders&gt;');
    expect(html).not.toContain('<Traders>');
  });

  it('renders goods documents with the format columns and the initials when there is no logo', () => {
    const model: DocumentLayoutViewModel = {
      documentTitle: 'GOODS RECEIPT', documentNumber: 'GR-7', documentDate: '26 Nov 2026', companyName: 'A & B', companyLines: company,
      brandingLogoUrl: null, brandingInitials: 'AB', partyLabel: 'Received From', partyName: 'Hill Traders', partyLines: [],
      metaRows: [{ label: 'PO Reference', value: 'PO-18' }], lines: [{ code: 'TEA-1', description: 'Tea', qty: '5', unitPrice: '₹10.00', amount: '₹50.00' }],
      showExtraColumn: false, extraColumnHeader: '', totals: [{ label: 'TOTAL', value: '₹50.00', bold: true }], padRowCount: 1,
    };
    const html = buildDocumentLayoutHtml(model);
    expect(html).toContain('<div class="mark boxed">AB</div>');
    expect(html).toContain('Received From:');
    expect(html.indexOf('>Quantity<')).toBeLessThan(html.indexOf('>Item #<'));
    expect(html).toContain('<div class="tk grand" style="grid-row: 1">TOTAL</div>');
    expect(html).not.toContain('&amp;amp;');
  });

  it('renders a purchase order with supplier, delivery address and escaped values', () => {
    const model: PurchaseOrderPdfViewModel = {
      poNumber: 'PO-18', poDate: '26 Nov 2026', buyerName: 'Ravi & Sons', buyerLines: company, brandingLogoUrl: null, brandingInitials: 'RS',
      supplierTitle: 'Hill <Country>', supplierLines: ['Ooty'], deliveryLines: ['Chennai Central Store', ' '], deliveryDate: '30 Nov 2026', paymentTerms: 'Net 30',
      requestedBy: '', department: '', lines: [], padRowCount: 1, specialInstructions: 'Call first', totalNet: '₹0.00', delivery: '₹0.00', taxTotal: '₹0.00', grandTotal: '₹0.00',
    };
    const html = buildPurchaseOrderHtml(model);
    expect(html).toContain('<div class="title">Purchase Order</div>');
    expect(html).toContain('Payment terms: Net 30');
    expect(html).toContain('Supplier:');
    expect(html).toContain('Hill &lt;Country&gt;');
    expect(html).toContain('Deliver To:</td><td class="v">Chennai Central Store</td>');
    expect(html).not.toContain('Requested By:');
    expect(html).toContain('Ravi &amp; Sons');
  });
  it("prints each line's quantity even when the app registers a global 'qty' helper", () => {
    // PdfRendererService registers Handlebars helpers named qty/date/currency; a bare {{qty}} would call the helper.
    Handlebars.registerHelper('qty', () => '0.00');
    try {
      expect(buildGstSalesDocumentHtml(invoice)).toContain('<td class="center">2</td>');
      const layout = buildDocumentLayoutHtml({
        documentTitle: 'TAX INVOICE', documentNumber: 'INV-2', documentDate: '26 Nov 2026', companyName: 'A', companyLines: [],
        partyLabel: 'Bill To', partyName: 'B', partyLines: [], metaRows: [], showExtraColumn: false, extraColumnHeader: '',
        lines: [{ code: 'S-1', description: 'Sugar', qty: '20.00 unit', unitPrice: '₹240.00', amount: '₹4,800.00' }],
        totals: [], padRowCount: 0,
      });
      expect(layout).toContain('<td class="center">20.00 unit</td>');
    } finally {
      Handlebars.unregisterHelper('qty');
    }
  });

  it('prints an export on the commercial invoice form, with empty boxes for what the invoice does not hold', () => {
    const commercial: CommercialInvoiceData = {
      invoiceNumber: 'INV-45', date: '26 Nov 2026', customerPo: 'SO-31', dateOfExport: '25 Nov 2026', countryOfOrigin: 'India', blAwbNumber: '',
      finalDestination: 'United Arab Emirates', exportRoute: 'Port INMAA1', termsOfSale: '', termsOfPayment: 'Payment is due within 30 days.',
      freight: null, marks: '', notifyParty: [], references: ['Shipping Bill No. 77', 'LUT AD33'], currency: 'USD',
      lines: [{ qty: '500 unit', description: 'Ceylon Tea & Co', hsn: '0902', unitPrice: '$2.40', total: '$1,200.00' }],
      subtotal: '$1,200.00', handling: '-', freightCharge: '-', misc: '-', total: '$1,200.00',
      certification: '"We hereby certify this invoice to be true and correct."', exportStatement: ['These goods were exported from India to United Arab Emirates'],
    };
    const html = buildCommercialInvoiceHtml({ companyName: 'Ravi & Sons', companyLines: company, partyName: 'Global Foods', partyLines: ['Dubai'], commercial });
    expect(html).toContain('<h1>COMMERCIAL INVOICE</h1>');
    for (const box of ['Shipper / Exporter', 'Consignee', 'Notify Party / Intermediate Consignee', 'B/L / AWB Number', 'Export Route / Carrier', 'Terms of Sale', 'Marks:']) {
      expect(html).toContain(box);
    }
    expect(html).toContain('Total Price (USD)');
    expect(html).toContain('<td class="center">500 unit</td><td>Ceylon Tea &amp; Co</td><td class="center">0902</td>');
    expect(html).toContain('Shipping Bill No. 77 · LUT AD33');
    expect(html).toContain('id="page-count"');
    expect(html).not.toContain('&amp;amp;');
  });
});
