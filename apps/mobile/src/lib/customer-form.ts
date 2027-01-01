import { isSameText } from '@/lib/as-sent';
import type { OwnAnswers } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';
import type { SameRules } from '@/lib/kit/form-values';
import { sameAnswers } from '@/lib/kit/own-answers';

/**
 * The add / edit customer form (mobile 3.2, R4): what is sent, what is wrong in it, and the existing customer a refused duplicate
 * names. Credit limits stay on the website (they need a credit controller). Tested in customer-form.test.ts.
 */
export type CustomerForm = {
  customerName: string;
  phone: string;
  email: string;
  taxId: string;
  pan: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
};

export const EMPTY_CUSTOMER: CustomerForm = { customerName: '', phone: '', email: '', taxId: '', pan: '', street: '', city: '', state: '', postalCode: '' };

export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The body to send (empty fields left out on a new customer, cleared on an edit), or the first problem. */
export function customerBody(form: CustomerForm, editing: boolean): { body: Record<string, string | null>; problem: null } | { body: null; problem: string } {
  const name = form.customerName.trim();
  if (name.length < 2) return { body: null, problem: 'Enter the customer’s name.' };
  const email = form.email.trim();
  if (email && !EMAIL.test(email)) return { body: null, problem: 'Check the email address.' };
  const taxId = form.taxId.trim().toUpperCase();
  if (taxId && !GSTIN.test(taxId)) return { body: null, problem: 'A GSTIN has 15 characters, like 29ABCDE1234F1Z5.' };
  const pan = form.pan.trim().toUpperCase();
  if (pan && !PAN.test(pan)) return { body: null, problem: 'A PAN has 10 characters, like ABCDE1234F.' };
  const body: Record<string, string | null> = { customerName: name };
  const fields: [keyof CustomerForm, string][] = [
    ['phone', form.phone.trim()],
    ['email', email],
    ['taxId', taxId],
    ['pan', pan],
    ['street', form.street.trim()],
    ['city', form.city.trim()],
    ['state', form.state.trim()],
    ['postalCode', form.postalCode.trim()],
  ];
  for (const [key, value] of fields) {
    if (value) body[key] = value;
    else if (editing) body[key] = null;
  }
  return { body, problem: null };
}

/** The page of the form: also the shop, which a new customer gets, the company's own fields, and whether the customer is in use, which only a change asks about. */
export type CustomerEntry = CustomerForm & { shopId: string; isActive: boolean; own: OwnAnswers };
export const emptyCustomer = (shopId: string): CustomerEntry => ({ ...EMPTY_CUSTOMER, shopId, isActive: true, own: {} });

type Saved = { [K in keyof CustomerForm]?: string | null };
/** A saved customer in the form. `own`: what it holds of the company's fields (lib/kit/own-answers). */
export const customerEntry = (customer: Saved & { isActive: boolean }, own: OwnAnswers): CustomerEntry => ({
  ...(Object.fromEntries(Object.keys(EMPTY_CUSTOMER).map((name) => [name, customer[name as keyof CustomerForm] ?? ''])) as CustomerForm),
  // It stays in its shop.
  shopId: '',
  isActive: customer.isActive,
  own,
});

/** What is wrong, all of it at once, by the fields of the form. `isNew`: it needs a shop. */
export function customerProblems({ customerName, email, taxId, pan, shopId }: CustomerEntry, { isNew }: { isNew: boolean }): FieldErrors {
  const gstin = taxId.trim().toUpperCase();
  const number = pan.trim().toUpperCase();
  return {
    ...(isNew && !shopId ? { shopId: 'Choose the shop' } : {}),
    ...(customerName.trim().length < 2 ? { customerName: 'Enter the customer’s name' } : {}),
    ...(email.trim() && !EMAIL.test(email.trim()) ? { email: 'Check the email address' } : {}),
    ...(gstin && !GSTIN.test(gstin) ? { taxId: 'A GSTIN has 15 characters, like 29ABCDE1234F1Z5' } : {}),
    ...(number && !PAN.test(number) ? { pan: 'A PAN has 10 characters, like ABCDE1234F' } : {}),
  };
}

const IN_CAPITALS: readonly string[] = ['taxId', 'pan'];
/** What a change sends: only what was typed, and null for what was emptied. The company's own fields go beside it. */
export function customerPatch(typed: Partial<CustomerEntry>): Record<string, string | boolean | null> {
  const { own: _own, shopId: _shopId, isActive, ...texts } = typed;
  const sent = (Object.entries(texts) as [string, string][]).map(([name, value]): [string, string | null] => [name, (IN_CAPITALS.includes(name) ? value.trim().toUpperCase() : value.trim()) || null]);
  return { ...Object.fromEntries(sent), ...(isActive === undefined ? {} : { isActive }) };
}

/** What counts as saved after a lost answer, however the server writes it (lib/as-sent). */
const inAnyCase = (one: string, other: string) => isSameText(one.toLowerCase(), other.toLowerCase());
export const CUSTOMER_ALIKE: SameRules<CustomerEntry> = {
  customerName: isSameText, phone: isSameText, email: inAnyCase, taxId: inAnyCase, pan: inAnyCase, street: isSameText, city: isSameText, state: isSameText, postalCode: isSameText, own: sameAnswers,
};
export const CUSTOMER_LABELS: Record<Exclude<keyof CustomerEntry, 'shopId'>, string> = {
  customerName: 'Name', phone: 'Phone', email: 'Email', taxId: 'GSTIN', pan: 'PAN', street: 'Street', city: 'City', state: 'State', postalCode: 'PIN code', isActive: 'In use', own: 'Additional fields',
};

/** The customer a duplicate refusal names (the server's DUPLICATE_RECORD with its record id). */
export function duplicateCustomerId(error: unknown): string | null {
  const data = (error as { response?: { status?: number; data?: Record<string, unknown> } } | null)?.response;
  if (data?.status !== 409) return null;
  const body = (data.data ?? {}) as { error?: { code?: string; details?: { recordId?: string } }; code?: string; details?: { recordId?: string } };
  const code = body.error?.code ?? body.code;
  const id = body.error?.details?.recordId ?? body.details?.recordId;
  return code === 'DUPLICATE_RECORD' && typeof id === 'string' ? id : null;
}

/** The same for any record the server refuses as a duplicate (a supplier, too). */
export const duplicateRecordId = duplicateCustomerId;
