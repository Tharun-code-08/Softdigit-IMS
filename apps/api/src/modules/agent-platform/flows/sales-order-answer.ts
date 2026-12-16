import { parseItemLines, type ItemLine } from './item-lines';
import { OTHER_CUSTOMER } from './sales-order.flow';

/** What the form offered: ids only, and the warehouse a customer typed under "Other" would be added to. The database is asked again for everything that matters. */
export type SalesOrderOffer = { customers: string[]; newCustomerShopId: string | null };

/** The customer the person chose: one from the list (found again in the database by id), or a name typed for one that is not in it. */
export type CustomerChoice = { kind: 'listed'; id: string } | { kind: 'typed'; name: string };

export type SalesOrderAnswer = {
  customer: CustomerChoice;
  lines: ItemLine[];
  /** The items exactly as typed, to open the form again with. */
  itemsText: string;
  /** The list was longer than a draft takes: the rest was not read. */
  truncated: boolean;
  remarks: string;
};

/** Starting values to open the form again with after a problem: what was typed is kept exactly as typed. */
export type SalesOrderPrefill = Partial<{ customerId: string; customerName: string; items: string; remarks: string }>;

export type SalesOrderCheck = { ok: true; value: SalesOrderAnswer } | { ok: false; problems: string[]; prefill: SalesOrderPrefill };

/** More than any form can send (it holds 600 characters): a bigger value is not from the form, and is not read. */
const MAX_ITEMS_CHARS = 5_000;

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Checks what the sales order form sent. The customer must be one the form offered, or a typed name when the form offered that
 * (a warehouse to add a new customer to was known), and the items must have at least one line. The items are read by `parseItemLines`;
 * a line whose quantity was not clearly given is not a problem here: the draft says so and the person fixes it in the chat.
 */
export function checkSalesOrderAnswer(raw: Record<string, unknown>, offered: SalesOrderOffer | null): SalesOrderCheck {
  const problems: string[] = [];
  const prefill: SalesOrderPrefill = {};

  const customerId = text(raw.customer);
  const typedName = text(raw.customer_name);
  let customer: CustomerChoice | null = null;
  if (customerId === OTHER_CUSTOMER.id) {
    if (offered && !offered.newCustomerShopId) problems.push('A new customer cannot be added from here. Choose one from the list.');
    else if (typedName.length < 2) problems.push('Type the customer’s name (at least 2 letters), or choose one from the list.');
    else if (typedName.length > 150) problems.push('The customer’s name is too long (150 letters at most).');
    else {
      customer = { kind: 'typed', name: typedName };
      prefill.customerName = typedName;
    }
  } else if (customerId && (!offered || offered.customers.includes(customerId))) {
    customer = { kind: 'listed', id: customerId };
    prefill.customerId = customerId;
  } else problems.push('Choose a customer from the list.');

  const itemsText = typeof raw.items === 'string' ? raw.items : '';
  const parsed = itemsText.length > MAX_ITEMS_CHARS ? { lines: [], truncated: false } : parseItemLines(itemsText);
  if (itemsText.trim()) prefill.items = itemsText.trim().slice(0, MAX_ITEMS_CHARS);
  if (parsed.lines.length === 0) problems.push('List at least one item, one per line, for example: Rice 5kg, 10, 450');

  const remarks = text(raw.remarks);
  if (remarks.length > 200) problems.push('Remarks are too long (200 letters at most).');
  else if (remarks) prefill.remarks = remarks;

  if (problems.length > 0 || !customer) return { ok: false, problems, prefill };
  return { ok: true, value: { customer, lines: parsed.lines, itemsText: itemsText.trim().slice(0, MAX_ITEMS_CHARS), truncated: parsed.truncated, remarks } };
}
