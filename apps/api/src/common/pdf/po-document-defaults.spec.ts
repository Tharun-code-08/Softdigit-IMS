import { parsePoRemarks } from './po-remarks';
import { encodePoRemarks } from './po-remarks';
import { poLineTaxPercent, poPaymentTerms, purchaseOrderDocument, purchaseOrderRemarks } from './po-document-defaults';

const plant = { shopName: 'Main store', address: ' 12 MG Road ', contactPerson: 'Meena', mobile: '9876500000', email: 'store@example.test' };

describe('purchase order document defaults', () => {
  it('writes the marker exactly as the web does, so the web and the phone read it the same', () => {
    // The same string the web and phone tests pin: text above, then the marker.
    const text = encodePoRemarks('Deliver soon', { paymentTerms: 'Net 30', lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 5 }] });
    expect(text).toBe('Deliver soon\n<!--PO_DOCUMENT:{"paymentTerms":"Net 30","lineItemTaxes":[{"lineIndex":0,"productId":"p1","taxPercent":5}]}-->');
    expect(parsePoRemarks(text).document.lineItemTaxes).toEqual([{ lineIndex: 0, productId: 'p1', taxPercent: 5 }]);
  });

  it('adds nothing when there are no document fields', () => {
    expect(encodePoRemarks(' hello ', {})).toBe('hello');
    expect(encodePoRemarks('', { fob: '' })).toBe('');
  });

  it('keeps the supplier’s terms only when the order form offers them, else Net 30', () => {
    expect(poPaymentTerms('Net 45')).toBe('Net 45');
    expect(poPaymentTerms(' Immediate ')).toBe('Immediate');
    expect(poPaymentTerms('Net 90')).toBe('Net 30');
    expect(poPaymentTerms(null)).toBe('Net 30');
  });

  it('charges no GST on a non-taxable product and never a negative rate', () => {
    expect(poLineTaxPercent({ taxPreference: 'NON_TAXABLE' }, 18)).toBe(0);
    expect(poLineTaxPercent({ taxPreference: 'TAXABLE' }, 12)).toBe(12);
    expect(poLineTaxPercent({}, -5)).toBe(0);
    expect(poLineTaxPercent({}, Number.NaN)).toBe(0);
  });

  it('gives each line its GST by position and product, the plant as ship-to, and MRP pricing', () => {
    const doc = purchaseOrderDocument({
      lines: [{ productId: 'p1', taxPercent: 5 }, { productId: 'p1', taxPercent: 12 }],
      paymentTerms: 'Net 30',
      requisitioner: ' Asha ',
      plant,
      pricesIncludeTax: true,
    });
    expect(doc).toMatchObject({
      requisitioner: 'Asha',
      paymentTerms: 'Net 30',
      pricesIncludeTax: true,
      shipToCompany: 'Main store',
      shipToAddress: '12 MG Road',
      shipToPhone: '9876500000',
      contactEmail: 'store@example.test',
      lineItemTaxes: [{ lineIndex: 0, productId: 'p1', taxPercent: 5 }, { lineIndex: 1, productId: 'p1', taxPercent: 12 }],
    });
  });

  it('leaves out MRP pricing when the company priced without GST, and the ship-to when there is no plant', () => {
    const doc = purchaseOrderDocument({ lines: [{ productId: 'p1', taxPercent: 0 }], paymentTerms: 'Net 30', pricesIncludeTax: false });
    expect(doc.pricesIncludeTax).toBeUndefined();
    expect(doc.shipToCompany).toBeUndefined();
  });

  it('stores the person’s remarks above the document, and the web parses it back', () => {
    const remarks = purchaseOrderRemarks('Urgent', purchaseOrderDocument({ lines: [{ productId: 'p1', taxPercent: 5 }], paymentTerms: 'Net 30', plant, pricesIncludeTax: true }));
    const parsed = parsePoRemarks(remarks);
    expect(parsed.humanRemarks).toBe('Urgent');
    expect(parsed.document.paymentTerms).toBe('Net 30');
    expect(parsed.document.pricesIncludeTax).toBe(true);
    expect(purchaseOrderRemarks(null, {})).toBe('');
  });
});
