import { customerBody, EMPTY_CUSTOMER, GSTIN } from '@/lib/customer-form';
import type { FieldErrors } from '@/lib/errors';
import { ABOUT_FIELDS } from '@/lib/company-fields';
import { EMPTY_SUPPLIER, supplierBody } from '@/lib/supplier-form';

/**
 * A customer or a supplier added from inside a form, with the few things that a document needs of them. The rest is filled in on
 * their own page. Pure rules, tested in quick-party.test.ts; components/QuickParty shows it.
 */
export type QuickParty = {
  name: string;
  phone: string;
  taxId: string;
  state: string;
  /** Customers belong to a shop, suppliers to the whole company. */
  shopId: string;
};

/** What was typed into the search is the name, or the number when it is one. */
export function startOf(typed: string, shopId: string): QuickParty {
  const text = typed.trim();
  const isNumber = text !== '' && /^[+\d][\d\s()-]*$/.test(text);
  return { name: isNumber ? '' : text, phone: isNumber ? text : '', taxId: '', state: '', shopId };
}

/** What is wrong, by the fields of the window. */
export function quickProblems({ name, taxId, shopId }: QuickParty, needsShop: boolean): FieldErrors {
  const gstin = taxId.trim().toUpperCase();
  return {
    ...(needsShop && !shopId ? { shopId: 'Choose the shop' } : {}),
    ...(name.trim().length < 2 ? { name: 'Enter the name' } : {}),
    ...(gstin && !GSTIN.test(gstin) ? { taxId: 'A GSTIN has 15 characters, like 29ABCDE1234F1Z5' } : {}),
  };
}

/** The body of the same route that the full form saves to. Call it once `quickProblems` has found nothing. */
export function quickBody(kind: 'customer' | 'supplier', { name, phone, taxId, state, shopId }: QuickParty): Record<string, string | null> {
  const same = { phone, taxId, state };
  const { body } = kind === 'customer' ? customerBody({ ...EMPTY_CUSTOMER, ...same, customerName: name }, false) : supplierBody({ ...EMPTY_SUPPLIER, ...same, supplierName: name }, false);
  return { ...body, ...(kind === 'customer' ? { shopId } : {}) };
}

/** The company asks for more than this window has room for. */
export const asksForMore = (code: string | undefined): boolean => ABOUT_FIELDS.has(code);
