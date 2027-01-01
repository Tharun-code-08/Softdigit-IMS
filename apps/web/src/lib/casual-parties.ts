/**
 * Casual parties (mirrors the API's common/utils/casual-parties): a walk-in buyer is billed to the plant's one walk-in
 * customer, a one-time seller's purchase order to the company's one "One Time Supplier" record; each document keeps
 * the person's own name and contact details. The server checks the same rules.
 */

/** The plant's walk-in customer record. */
export const WALK_IN_CUSTOMER_CODE = 'WALK-IN';
/** The company's One Time Supplier record. */
export const ONE_TIME_SUPPLIER_CODE = 'ONE-TIME';
export const ONE_TIME_SUPPLIER_NAME = 'One Time Supplier';

/** The picker value that stands for "Walk-in customer" (not a customer id). */
export const WALK_IN_OPTION = 'walk-in';

/**
 * Guest house till: who a sale with no named customer is to. All of them are billed to the branch's one walk-in record;
 * the choice is kept as the buyer's name on the bill, so it prints and can be searched for in the invoices.
 */
export const TOKEN_CUSTOMER = 'Token customer';
export const GUEST_HOUSE_SALE_TYPES = ['Executive Sales', 'Stoppage Sales', 'Other Sales'] as const;
const SALE_TYPE_OPTION = 'sale-type:';
export const saleTypeOption = (type: string) => `${SALE_TYPE_OPTION}${type}`;
/** The sale type a picker value stands for, or null. */
export const saleTypeOf = (value: string): string | null => (value.startsWith(SALE_TYPE_OPTION) ? value.slice(SALE_TYPE_OPTION.length) : null);

/** The buyer's name kept on a guest house sale: "Token customer", "Ravi", "Executive Sales" or "Executive Sales · Ravi". */
export function guestHouseBuyerName(saleType: string | null, typed: string): string {
  const name = typed.trim();
  if (!saleType) return name || TOKEN_CUSTOMER;
  return name ? `${saleType} · ${name}` : saleType;
}

/** Whether a walk-in buyer's name already says what kind of buyer it is, so "walk-in" beside it would only confuse. */
export function namesSaleType(name: string | null | undefined): boolean {
  return [TOKEN_CUSTOMER, ...GUEST_HOUSE_SALE_TYPES].some((type) => name === type || name?.startsWith(`${type} · `));
}

const NAME_MAX = 120;
const PHONE_PATTERN = /^\+?[0-9(][0-9\s\-()]*$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isWalkInCustomer(customer: { customerCode?: string | null } | null | undefined): boolean {
  return customer?.customerCode === WALK_IN_CUSTOMER_CODE;
}

export function isOneTimeSupplier(supplier: { supplierCode?: string | null } | null | undefined): boolean {
  return supplier?.supplierCode === ONE_TIME_SUPPLIER_CODE;
}

function nameProblem(value: string | null | undefined, label: string): string | null {
  const name = (value ?? '').trim();
  if (!name) return `Enter the ${label}`;
  if (name.length > NAME_MAX) return `The ${label} is too long (at most ${NAME_MAX} characters)`;
  return null;
}

/** What is wrong with a mobile number as typed (7 to 15 digits, a leading + allowed), or null; empty is fine unless required. */
export function phoneProblem(value: string | null | undefined, label: string, required = false): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return required ? `Enter the ${label}` : null;
  if (!PHONE_PATTERN.test(raw)) return `The ${label} can only have digits, spaces, dashes and a leading +`;
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length < 7 || digits.length > 15) return `The ${label} must have 7 to 15 digits`;
  return null;
}

function emailProblem(value: string | null | undefined, label: string): string | null {
  const email = (value ?? '').trim();
  if (!email) return null;
  return email.length > 254 || !EMAIL_PATTERN.test(email) ? `The ${label} is not a valid email address` : null;
}

/** A walk-in buyer: the name is required, the mobile number optional. */
export function walkInProblem(name: string | null | undefined, phone: string | null | undefined): string | null {
  return nameProblem(name, "walk-in customer's name") ?? phoneProblem(phone, "walk-in customer's mobile number");
}

/** A one-time supplier: name and mobile number required, email optional. */
export function oneTimeSupplierProblem(details: { name?: string | null; phone?: string | null; email?: string | null }): string | null {
  return (
    nameProblem(details.name, "one-time supplier's name") ??
    phoneProblem(details.phone, "one-time supplier's mobile number", true) ??
    emailProblem(details.email, "one-time supplier's email")
  );
}

/** How a document's buyer shows: a walk-in buyer by their own name, else the customer's. */
export function invoiceBuyerName(invoice: { walkInName?: string | null; customer?: { customerName?: string | null } | null }): string {
  return invoice.walkInName ?? invoice.customer?.customerName ?? '';
}

/** How a document's supplier shows: a one-time supplier by their own name, else the supplier name given. */
export function supplierDisplayName(supplierName: string | null | undefined, po: { oneTimeSupplierName?: string | null } | null | undefined): string {
  return po?.oneTimeSupplierName ? `${po.oneTimeSupplierName} (one-time)` : (supplierName ?? '');
}
