/**
 * The add / edit customer form (mobile 3.2, R4): what is sent, the first problem to fix, and the existing customer a
 * refused duplicate names.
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

/** The body to send (empty fields left out on a new customer, cleared on an edit), or the first problem. */
export function customerBody(form: CustomerForm, editing: boolean): { body: Record<string, string | null>; problem: null } | { body: null; problem: string } {
  const name = form.customerName.trim();
  if (name.length < 2) return { body: null, problem: 'Enter the customer’s name.' };
  const email = form.email.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { body: null, problem: 'Check the email address.' };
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
