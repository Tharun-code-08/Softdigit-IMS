/** Which contract the answer to a preview is held against (hooks/use-document-preview). Tested in preview-contract.test.ts. */
import { invoicePreview } from '@/contracts/invoice';
import { orderPreview } from '@/contracts/order';
import { quotePreview } from '@/contracts/quote';
import type { Contract } from '@/contracts/shape';
import { supplierBillPreview } from '@/contracts/supplier-bill';
import { tillPreview } from '@/contracts/till';

const PREVIEWS: readonly Contract[] = [invoicePreview, orderPreview, quotePreview, supplierBillPreview, tillPreview];

/** A changed draft is worked out under its own address (/sales-orders/:id/preview), with the same answer as a new one. None for a route without a contract. */
export const previewContract = (path: string): Contract | undefined =>
  PREVIEWS.find((preview) => preview.path === path || preview.path === path.replace(/\/[^/]+\/preview$/, '/preview'));
