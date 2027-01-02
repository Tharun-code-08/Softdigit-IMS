import { expect, it } from 'vitest';
import { previewContract } from './preview-contract';

const nameOf = (path: string) => previewContract(path)?.name;

it('knows the preview of a new document, and of a draft that is changed', () => {
  expect(['/invoices/preview', '/sales-orders/preview', '/sales-quotations/preview', '/supplier-bills/preview', '/pos/sales/preview'].map(nameOf)).toEqual(['invoice.preview', 'order.preview', 'quote.preview', 'supplierBill.preview', 'till.preview']);
  expect(['/sales-orders/5b1c-77/preview', '/sales-quotations/5b1c-77/preview'].map(nameOf)).toEqual(['order.preview', 'quote.preview']);
});

it('takes no other answer for one of those', () => {
  expect(['/supplier-bills/from-gr/5b1c-77/preview', '/credit-notes/preview', '/returns/customer/preview'].map(nameOf)).toEqual([undefined, undefined, undefined]);
});
