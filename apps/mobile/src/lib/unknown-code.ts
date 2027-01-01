/** What is offered for a scanned code that no product has. Pure rules, tested in unknown-code.test.ts; hooks/use-unknown-code asks. */
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import type { UnknownBarcodePolicy } from '@/lib/scan-add';

/** The screen that has scanned it. */
export type ScannedOn = 'products' | 'receipt' | 'issue' | 'till' | 'count';

export type UnknownCodeOffer = {
  title: string;
  /** In place of what cannot be done, or null. */
  text: string | null;
  /** A new product, or a link to one. */
  canSolve: boolean;
  /** "Wrong code": it is written down for whoever looks after the codes. */
  canReport: boolean;
  /** The form of a new product opens by itself. */
  startsNew: boolean;
};

/** `policy`: what the company has decided about codes that nobody knows. */
export function unknownCodeOffer({ policy, canWrite, isReadOnly }: { policy: UnknownBarcodePolicy; canWrite: boolean; isReadOnly: boolean }): UnknownCodeOffer {
  const closed = { title: 'Barcode not found', canSolve: false, startsNew: false };
  if (policy === 'REJECT') {
    return { ...closed, title: 'Barcode not allowed', text: 'This barcode is not registered. Registration of unknown barcodes is disabled by company policy.', canReport: false };
  }
  if (isReadOnly) return { ...closed, text: READ_ONLY_MESSAGE, canReport: false };
  if (!canWrite) return { ...closed, text: 'No product has this barcode. Ask somebody who can add products.', canReport: true };
  return { title: closed.title, text: null, canSolve: true, canReport: true, startsNew: policy === 'AUTO_CREATE' };
}

/** The form of a product that is added for a code: an unfinished save of it is found again by the same code, also one of an earlier version of the app. */
export const quickProductForm = (code: string): string => `barcode-product:${code}`;

/** The server refuses to sell what is not in stock, so at the till it is asked for with the new product. */
export const asksForStock = (where: ScannedOn): boolean => where === 'till';
/** Where stock comes in with the new product, its purchase price is what that stock is worth in the books. */
export const asksForCost = (where: ScannedOn): boolean => where === 'receipt' || where === 'till';
