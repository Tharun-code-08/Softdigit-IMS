import { PLACE_OF_SUPPLY_STATES } from '@/lib/gst-states';

/**
 * What the buyer confirms for the GST invoice of a subscription (sent as `billingDetails` with the order). Every field is
 * optional: a buyer without a GSTIN still gets an invoice. The server is the judge (it verifies the GSTIN's check
 * character and that the state agrees with it); this only catches the plain typos before the order is made.
 */
export type BillingDetailsForm = {
  legalName: string;
  gstin: string;
  stateCode: string;
  address: string;
  email: string;
};

export type BillingDetailsPayload = {
  legalName?: string;
  gstin?: string;
  stateCode?: string;
  address?: string;
  email?: string;
};

export const EMPTY_BILLING_DETAILS: BillingDetailsForm = { legalName: '', gstin: '', stateCode: '', address: '', email: '' };

/** The shape of a GSTIN: state digits, PAN, entity number, "Z", check character. The check character itself is the server's to verify. */
const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const EMAIL_SHAPE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/;

/** A GSTIN as the server reads it: upper case, no spaces. */
export const cleanGstin = (value: string) => value.replace(/\s+/g, '').toUpperCase();

export const BILLING_STATES = PLACE_OF_SUPPLY_STATES;

export type BillingDetailsErrors = Partial<Record<keyof BillingDetailsForm, string>>;

export function validateBillingDetails(form: BillingDetailsForm): BillingDetailsErrors {
  const errors: BillingDetailsErrors = {};
  const gstin = cleanGstin(form.gstin);
  if (gstin) {
    if (gstin.length !== 15) errors.gstin = 'A GSTIN has 15 characters.';
    else if (!GSTIN_SHAPE.test(gstin)) errors.gstin = 'That does not look like a GSTIN. Check it and try again.';
    else if (form.stateCode && form.stateCode !== gstin.slice(0, 2)) errors.stateCode = 'The state does not match the GSTIN.';
  }
  if (form.email.trim() && !EMAIL_SHAPE.test(form.email.trim())) errors.email = 'Enter a valid email address.';
  return errors;
}

/**
 * The `billingDetails` to send, or undefined when nothing was filled in (then the key is left out of the order). The state
 * is taken from the GSTIN when none is chosen. The email is sent only when `sendEmail` says so: it was loaded from the
 * saved billing contact or the buyer typed in it. The server keeps the saved contact when the key is absent and clears it
 * when it is empty, so a form that never asked about it must not send it.
 */
export function billingDetailsPayload(form: BillingDetailsForm, sendEmail: boolean): BillingDetailsPayload | undefined {
  const gstin = cleanGstin(form.gstin);
  const payload: BillingDetailsPayload = {};
  const legalName = form.legalName.trim();
  const address = form.address.trim();
  if (legalName) payload.legalName = legalName;
  if (gstin) payload.gstin = gstin;
  const stateCode = form.stateCode || (gstin.length === 15 ? gstin.slice(0, 2) : '');
  if (stateCode) payload.stateCode = stateCode;
  if (address) payload.address = address;
  if (sendEmail) payload.email = form.email.trim();
  const hasContent = Object.entries(payload).some(([key, value]) => (key === 'email' ? Boolean(value) : true));
  return hasContent ? payload : undefined;
}
