import { buildSubscriptionInvoicePdfViewModel } from './subscription-invoice.builder';

const invoice = (over: Record<string, unknown> = {}) =>
  ({
    id: 'i1', invoiceNumber: 'SDI/26-27/000123', companyId: 'c1', plan: 'PRO', billingCycle: 'YEARLY',
    amountPaise: 3_000_000, taxPaise: 540_000, totalPaise: 3_540_000, currency: 'INR', gstNumber: '29ABCDE1234F1ZW',
    billingAddressSnapshot: { companyName: 'Acme Traders', address: '1 MG Road\nBengaluru', gstNumber: '29ABCDE1234F1ZW', stateCode: '29' },
    issuedAt: new Date('2027-06-01T00:00:00Z'), pdfStorageKey: null, documentType: 'INVOICE', relatedInvoiceId: null,
    cgstPaise: 270_000, sgstPaise: 270_000, igstPaise: 0, gstPercent: 18, placeOfSupply: '29', sacCode: '998431', sellerGstin: '29AAAAA0000A1Z5',
    periodStartsAt: new Date('2027-06-01T00:00:00Z'), periodEndsAt: new Date('2028-06-01T00:00:00Z'), createdAt: new Date(),
    company: { companyName: 'Acme', address: null, companyCode: 'ACME' },
    ...over,
  }) as never;

describe('subscription invoice PDF', () => {
  it('shows a tax invoice with the taxable value, CGST and SGST, place of supply, SAC and period', () => {
    const vm = buildSubscriptionInvoicePdfViewModel(invoice());
    expect(vm.documentTitle).toBe('TAX INVOICE');
    expect(vm.totals.map((t) => t.label)).toEqual(['Taxable value', 'CGST 9%', 'SGST 9%', 'Total Paid']);
    expect(vm.totals.at(-1)?.value).toMatch(/35,400/);
    expect(vm.metaRows.map((r) => r.label)).toEqual(expect.arrayContaining(['Period', 'SAC', 'Place of supply']));
    expect(vm.companyLines).toContain('GSTIN: 29AAAAA0000A1Z5');
    expect(vm.partyLines).toContain('GSTIN: 29ABCDE1234F1ZW');
  });

  it('shows IGST for an inter-state supply', () => {
    const vm = buildSubscriptionInvoicePdfViewModel(invoice({ cgstPaise: 0, sgstPaise: 0, igstPaise: 540_000, placeOfSupply: '27' }));
    expect(vm.totals.map((t) => t.label)).toEqual(['Taxable value', 'IGST 18%', 'Total Paid']);
  });

  it('keeps an invoice from before GST as it was: subscription invoice, one tax line, no SAC', () => {
    const vm = buildSubscriptionInvoicePdfViewModel(
      invoice({ amountPaise: 39_900, taxPaise: 0, totalPaise: 39_900, cgstPaise: 0, sgstPaise: 0, gstPercent: 0, placeOfSupply: null, periodStartsAt: null, periodEndsAt: null, sellerGstin: null, billingAddressSnapshot: null, gstNumber: null }),
    );
    expect(vm.documentTitle).toBe('SUBSCRIPTION INVOICE');
    expect(vm.totals.map((t) => t.label)).toEqual(['Subtotal', 'Tax', 'Total Paid']);
    expect(vm.metaRows.map((r) => r.label)).toEqual(['Plan', 'Billing', 'Currency']);
  });

  it('names the 2027 plan on a document with GST, and keeps the old name on one without', () => {
    const planRow = (over: Record<string, unknown>) =>
      buildSubscriptionInvoicePdfViewModel(invoice(over)).metaRows.find((r) => r.label === 'Plan')?.value;
    expect(planRow({})).toBe('Starter');
    expect(planRow({ plan: 'PLUS' })).toBe('Growth');
    expect(planRow({ taxPaise: 0, cgstPaise: 0, sgstPaise: 0 })).toBe('Pro');
    expect(planRow({ plan: 'PLUS', taxPaise: 0, cgstPaise: 0, sgstPaise: 0 })).toBe('Plus');
  });

  it('shows a credit note as one', () => {
    const vm = buildSubscriptionInvoicePdfViewModel(invoice({ documentType: 'CREDIT_NOTE', invoiceNumber: 'SCN/26-27/000004' }));
    expect(vm.documentTitle).toBe('CREDIT NOTE');
    expect(vm.partyLabel).toBe('Credit To');
    expect(vm.totals.at(-1)?.label).toBe('Total Credited');
  });
});
