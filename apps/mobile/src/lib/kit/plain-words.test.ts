import { describe, expect, it } from 'vitest';
import { appFiles, countBy, grown, textsOf } from './source-files';
import { oldWords, saidIn, titleCases } from './source-rules';

/**
 * One word for one thing, and no capitals in the middle of a label. The words stand in `GOES` of source-rules. The numbers are
 * those of today and may only become less, as in read-aloud.test.ts. HR and the CRM have the words of their own pages on the website.
 */
const OTHERS_WORDS = /(^|\/)(hr|crm)\/|\/use-(hr|crm)\b/;

/** What is no word for a person, or is a name. */
const NAMES = ['Privacy Policy', 'Connect Google'];
const UNSAID: Record<string, readonly string[]> = {
  // Values that are sent, and drafts on the phones hold them too: what is drawn for them can change, and they cannot.
  'src/lib/goods-issue-form.ts': ['Sales Order'],
  'app/(app)/goods-issues/new.tsx': ['Sales Order'],
  'src/lib/po-form.ts': [
    'Warehouse', 'One Time Supplier', 'Prepaid & Add — Seller pays, invoices buyer', 'FOB Origin — Buyer owns from seller dock', 'FOB Destination — Seller risk until delivery',
    'FOB Origin, Freight Prepaid', 'FOB Origin, Freight Collect', 'FOB Destination, Freight Prepaid', 'FOB Destination, Freight Collect',
  ],
  'src/lib/device-info.ts': ['Unknown Device'],
  // Only compared, or only for the log.
  'src/lib/errors.ts': ['Network Error'],
  'src/lib/crash-scrub.ts': ['Error'],
  'src/lib/device-id.ts': ['Failed to get device ID:'],
  // Examples.
  'app/invite.tsx': ['Asha Rao'],
  'app/(auth)/create-account.tsx': ['Asha Rao'],
  // Where a photo was taken.
  'src/lib/photo-tags.ts': ['The location details could not be removed from that photo, so it was not added. Try again, or choose another.'],
};
/** The names of the states. */
const STATES = 'src/lib/kit/state-names.ts';

/** Texts with a word that has another one in this app, such as "plant" for a shop. */
const WORDS: Record<string, number> = {
  'api/client': 1,
  'app/_layout': 2,
  'app/(tabs)/index': 3,
  'app/accounting': 1,
  'app/credit-notes': 10,
  'app/customers': 4,
  'app/delivery-notes': 9,
  'app/eway-bills': 6,
  'app/goods-issues': 12,
  'app/goods-receipts': 10,
  'app/invoices': 14,
  'app/pos': 2,
  'app/purchase-orders': 3,
  'app/record-payment': 1,
  'app/returns': 1,
  'app/sales-orders': 5,
  'app/settings': 1,
  'app/stock-transfers': 6,
  'app/supplier-returns': 2,
  'app/sync-status': 1,
  'app/warehouses': 12,
  'components/ErrorBoundary': 1,
  'components/forms/CustomerFields': 1,
  'components/forms/PurchaseOrderFields': 3,
  'components/InvoiceFieldsSheet': 1,
  'components/InvoiceList': 1,
  'components/MoneyCard': 2,
  'components/PaymentPage': 1,
  'components/ReceiptLineCard': 2,
  'components/SaleLinesEditor': 1,
  'components/SignOutSheet': 1,
  'hooks/use-invoice-from': 3,
  'hooks/use-queue-form': 1,
  'lib/api-error': 1,
  'lib/apps/manifest': 7,
  'lib/assistant': 1,
  'lib/assistant-draft': 3,
  'lib/assistant-words': 2,
  'lib/documents/bill-form': 1,
  'lib/documents/credit-form': 1,
  'lib/documents/purchase-order-edit': 1,
  'lib/entry-view': 1,
  'lib/errors': 2,
  'lib/goods-issue-form': 1,
  'lib/invoice-chase': 1,
  'lib/kit/actions/customer': 1,
  'lib/kit/actions/delivery-note': 1,
  'lib/kit/actions/invoice': 2,
  'lib/kit/actions/sales-order': 1,
  'lib/offline-queue': 1,
  'lib/party-money': 2,
  'lib/po-form': 3,
  'lib/product-photo': 2,
  'lib/receipt-form': 1,
  'lib/search-kinds': 1,
  'lib/stock-count': 1,
  'lib/stock-transfer-form': 3,
  'lib/warehouse-queue': 6,
  'lib/whatsapp-send': 1,
};
/** Labels such as "Gross Amount", for "Gross amount". */
const CAPITALS: Record<string, number> = {
  'app/goods-issues': 2,
  'app/goods-receipts': 5,
  'app/purchase-orders': 6,
  'app/supplier-returns': 6,
  'components/forms/PurchaseOrderFields': 4,
  'components/PoLinesEditor': 4,
  'lib/documents/purchase-order-edit': 4,
  'lib/po-form': 2,
  'lib/supplier-return': 1,
};

const files = appFiles().filter((file) => !OTHERS_WORDS.test(file));
const said = (source: string, file: string) => saidIn(source, [...NAMES, ...(UNSAID[file] ?? [])]);

describe('the words of the app', () => {
  it('are found, or the numbers would say nothing', () => {
    const source = `
      import { plant } from '@/lib/plant';
      // A plant in a comment
      const key = 'warehouse'; const path = '/warehouses/new'; const code = 'SALES_ORDER';
      const title = isNew ? 'New invoice' : \`Receipt \${number ? 'No plant' : ''} saved\`;
      return <Row label="Gross Amount" onPress={() => go(a > b)}>Choose a shop, please {name}{/* A plant */}</Row>;`;
    expect(textsOf(source)).toEqual(['New invoice', 'Receipt … saved', 'No plant', 'Gross Amount', 'Choose a shop, please']);
    expect([oldWords(textsOf(source)), titleCases(textsOf(source))]).toEqual([3, 1]);
    expect(oldWords(['Store closing', 'Tax invoice', 'Make an e-invoice', 'Supplier’s invoice number', 'Update it from the App Store', 'Could not save'])).toBe(0);
    expect(oldWords(['Delivery plant', 'Storage location', 'Save as Draft', 'GR Qty', 'Sync status', 'Access denied', 'F.O.B.'])).toBe(7);
    expect(titleCases(['Ask AI', 'Before GST', 'New PO', 'Your role can’t do this', 'Products'])).toBe(0);
  });

  it('has no name in the lists above that is gone', () => {
    expect(Object.keys(UNSAID).filter((file) => !files.includes(file))).toEqual([]);
  });

  it('are one for each thing', () => expect(grown(countBy(files, (source, file) => oldWords(said(source, file))), WORDS)).toEqual([]));
  it('have a capital only at the start', () => expect(grown(countBy(files.filter((file) => file !== STATES), (source, file) => titleCases(said(source, file))), CAPITALS)).toEqual([]));
});
