import { GSTIN } from './customer-form';

/** The add / edit supplier form (mobile 3.3, T3): what is sent and the first problem to fix. Bank details stay on the website. */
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

export function supplierBody(form: SupplierForm, editing: boolean): { body: Record<string, string | null>; problem: null } | { body: null; problem: string } {
  const name = form.supplierName.trim();
  if (name.length < 2) return { body: null, problem: 'Enter the supplier’s name.' };
  const email = form.email.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { body: null, problem: 'Check the email address.' };
  const taxId = form.taxId.trim().toUpperCase();
  if (taxId && !GSTIN.test(taxId)) return { body: null, problem: 'A GSTIN has 15 characters, like 29ABCDE1234F1Z5.' };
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
