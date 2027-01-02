import type { OwnAnswers } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';
import type { SameRules } from '@/lib/kit/form-values';
import type { Status } from '@/lib/kit/status';
import { isSameText } from '@/lib/as-sent';
import { sameAnswers } from '@/lib/kit/own-answers';
import { cleanGstin, GSTIN, gstinProblem } from '@/lib/gstin';

/** The form of a supplier: what is sent, and what is wrong in it. Bank details and TDS stay on the website. Tested in supplier-form.test.ts. */
export type SupplierForm = {
  supplierName: string;
  contactPerson: string;
  phone: string;
  email: string;
  taxId: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  paymentTerms: string;
};

export const EMPTY_SUPPLIER: SupplierForm = { supplierName: '', contactPerson: '', phone: '', email: '', taxId: '', street: '', city: '', state: '', postalCode: '', paymentTerms: '' };

export const NOT_IN_USE: Status = { label: 'Inactive', tone: 'danger' };

/** The supplier that one-time purchase orders are booked to. The server keeps its name, its code and that it is in use. */
export const ONE_TIME_SUPPLIER_CODE = 'ONE-TIME';

export const isEmail = (text: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);

export function supplierBody(form: SupplierForm, editing: boolean): { body: Record<string, string | null>; problem: null } | { body: null; problem: string } {
  const name = form.supplierName.trim();
  if (name.length < 2) return { body: null, problem: 'Enter the supplier’s name.' };
  const email = form.email.trim();
  if (email && !isEmail(email)) return { body: null, problem: 'Check the email address.' };
  const taxId = cleanGstin(form.taxId);
  if (taxId && !GSTIN.test(taxId)) return { body: null, problem: 'A GSTIN has 15 characters, like 29ABCDE1234F1ZW.' };
  const body: Record<string, string | null> = { supplierName: name };
  const fields: [keyof SupplierForm, string][] = [
    ['contactPerson', form.contactPerson.trim()],
    ['phone', form.phone.trim()],
    ['email', email],
    ['taxId', taxId],
    ['street', form.street.trim()],
    ['city', form.city.trim()],
    ['state', form.state.trim()],
    ['postalCode', form.postalCode.trim()],
    ['paymentTerms', form.paymentTerms.trim()],
  ];
  for (const [key, value] of fields) {
    if (value) body[key] = value;
    else if (editing) body[key] = null;
  }
  return { body, problem: null };
}

/** The page of the form: also the company's own fields, and whether the supplier is in use, which only a change asks about. */
export type SupplierEntry = SupplierForm & { isActive: boolean; own: OwnAnswers };
export const emptySupplier = (): SupplierEntry => ({ ...EMPTY_SUPPLIER, isActive: true, own: {} });

type Saved = { [K in keyof SupplierForm]?: string | null };
/** A saved supplier in the form. `own`: what it holds of the company's fields (lib/kit/own-answers). */
export const supplierEntry = (supplier: Saved & { isActive: boolean }, own: OwnAnswers): SupplierEntry => ({
  ...(Object.fromEntries(Object.keys(EMPTY_SUPPLIER).map((name) => [name, supplier[name as keyof SupplierForm] ?? ''])) as SupplierForm),
  isActive: supplier.isActive,
  own,
});

/** `savedGstin`: that of the record. */
export function supplierProblems({ supplierName, email, taxId }: SupplierForm, savedGstin?: string): FieldErrors {
  const gstin = gstinProblem(taxId, savedGstin);
  return {
    ...(supplierName.trim().length < 2 ? { supplierName: 'Enter the supplier’s name' } : {}),
    ...(email.trim() && !isEmail(email.trim()) ? { email: 'Check the email address' } : {}),
    ...(gstin ? { taxId: gstin } : {}),
  };
}

/** What a change sends: only what was typed, and null for what was emptied. The company's own fields go beside it. */
export function supplierPatch(typed: Partial<SupplierEntry>): Record<string, string | boolean | null> {
  const { own: _own, isActive, ...texts } = typed;
  const sent = (Object.entries(texts) as [string, string][]).map(([name, value]): [string, string | null] => [name, (name === 'taxId' ? value.trim().toUpperCase() : value.trim()) || null]);
  return { ...Object.fromEntries(sent), ...(isActive === undefined ? {} : { isActive }) };
}

/** What counts as saved after a lost answer, however the server writes it (lib/as-sent). */
const inAnyCase = (one: string, other: string) => isSameText(one.toLowerCase(), other.toLowerCase());
export const SUPPLIER_ALIKE: SameRules<SupplierEntry> = {
  supplierName: isSameText, contactPerson: isSameText, phone: isSameText, email: inAnyCase, taxId: inAnyCase, street: isSameText, city: isSameText, state: isSameText, postalCode: isSameText, paymentTerms: isSameText, own: sameAnswers,
};
export const SUPPLIER_LABELS: Record<keyof SupplierEntry, string> = {
  supplierName: 'Name', contactPerson: 'Contact person', phone: 'Phone', email: 'Email', taxId: 'GSTIN', street: 'Street', city: 'City', state: 'State', postalCode: 'PIN code', paymentTerms: 'Payment terms', isActive: 'In use', own: 'Additional fields',
};
