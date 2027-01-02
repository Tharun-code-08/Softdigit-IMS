import type { AiToolCall } from './provider/ai-provider.interface';

/** Each of these is about one bill, and two for one customer are two payments or two emails: nothing of theirs is a correction by itself. */
const MONEY_TOOLS: ReadonlySet<string> = new Set(['ask_for_payment', 'record_customer_payment', 'record_supplier_payment']);
const MONEY_FIELDS = ['invoice_id', 'bill_id', 'invoice_number', 'bill_number', 'customer', 'supplier', 'amount', 'reference'];

/** What a drafting call is about: the same tool for the same party or product is a correction of the draft it just made. */
const subject = (call: AiToolCall): string => {
  const i = call.input ?? {};
  if (MONEY_TOOLS.has(call.name)) return `${call.name}:${MONEY_FIELDS.map((field) => String(i[field] ?? '').trim().toLowerCase()).join('|')}`;
  const first = [i.supplier, i.supplier_name, i.customer_query, i.customer_id, i.customer, i.description, i.product_query, i.product_id, i.to_shop, i.issue_type, i.action, i.po_number, i.po_id, i.so_number, i.so_id].find((v) => typeof v === 'string' && v.trim());
  return `${call.name}:${String(first ?? '').trim().toLowerCase()}`;
};

/** The list tool, adding products. */
export const isProductList = (call: AiToolCall): boolean => call.name === 'draft_stock_change_from_message' && call.input?.action === 'add_products';

/** The products of a call, whatever their quantities: the same ones again are a correction too. */
const goods = (call: AiToolCall): string => {
  const items = call.input?.items ?? call.input?.lines;
  return Array.isArray(items) ? items.map((l) => String(l?.product_query ?? l?.product_id ?? l?.name ?? '').trim().toLowerCase()).sort().join('|') : '';
};

/**
 * One chat has one draft waiting, and a new one takes its place. So when a model answers one message with several drafts ("add these
 * three products", two orders), all but the last would be lost without a word. The second is refused with what to do instead.
 */
export function secondDraft(made: AiToolCall | null, call: AiToolCall): string | null {
  if (!made || call.name === 'edit_draft' || subject(made) === subject(call) || (goods(call) && goods(made) === goods(call))) return null;
  if (made.name === 'create_product' && call.name === 'create_product') {
    return 'Tool failed: one create_product call drafts one product, and a second one replaces the first. Draft all the products of this message together: call draft_stock_change_from_message once with action add_products and one line for each, with its name and, as rate, its selling price ("Camlin Eraser 5" is name Camlin Eraser, rate 5).';
  }
  // The list of products takes the place of the single one drafted before it; nothing else may.
  if (made.name === 'create_product' && isProductList(call)) return null;
  return 'Tool failed: a draft was just made in this turn, and another would replace it. Tell the person this draft comes first, name what is left from their message, and say you will draft it once they approved or cancelled this one.';
}

/** The same where a new draft may take the place of one made for the same message, as in the app: only never of, or by, one about money. */
export const secondMoneyDraft = (made: AiToolCall | null, call: AiToolCall): string | null =>
  made && (MONEY_TOOLS.has(made.name) || MONEY_TOOLS.has(call.name)) ? secondDraft(made, call) : null;

/**
 * Goods for a customer drafted as a stock issue would leave with no order, invoice or customer on them. Refused only while the model
 * can draft the sale instead; the issue type "Sales Order" is for stock leaving against an order that exists.
 */
export function saleNotIssue(call: AiToolCall, offered: ReadonlySet<string>): string | null {
  const i = call.input ?? {};
  if (call.name !== 'create_goods_issue' || i.issue_type !== 'Sales Order' || !offered.has('create_sales_order')) return null;
  if (/\bSO[-\s]?\d/i.test(`${String(i.remarks ?? '')} ${String(i.other_reason ?? '')}`)) return null;
  return 'Tool failed: goods for a customer are a sale. Call create_sales_order with that customer and these items. The type "Sales Order" is only for stock leaving against an order that exists: write its number (SO-...) in remarks.';
}
