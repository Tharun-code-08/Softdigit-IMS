import type { AiToolCall } from './provider/ai-provider.interface';

/** What a drafting call is about: the same tool for the same party or product is a correction of the draft it just made. */
const subject = (call: AiToolCall): string => {
  const i = call.input ?? {};
  const first = [i.supplier, i.supplier_name, i.customer_query, i.customer_id, i.customer, i.description, i.product_query, i.product_id, i.to_shop, i.issue_type, i.action].find((v) => typeof v === 'string' && v.trim());
  return `${call.name}:${String(first ?? '').trim().toLowerCase()}`;
};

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
  // The list that replaces single products drafted before it.
  if (made.name === 'create_product') return null;
  return 'Tool failed: a draft was just made in this turn, and another would replace it. Tell the person this draft comes first, name what is left from their message, and say you will draft it once they approved or cancelled this one.';
}
