/**
 * GST on the phone's product form: the rates that can be picked, and the rate the server will give a
 * product saved without one (the same matching as the server and the website). Pure, tested in
 * gst.test.ts.
 */

/** The rates the server accepts, used until it has answered with its own list. */
export const GST_RATES: readonly string[] = ['0', '0.1', '0.25', '1', '1.5', '3', '5', '6', '7.5', '12', '18', '28', '40'];

export type GstRule = { id: string; rate: number; label: string; keywords: readonly string[] };

export type GstRules = { itemRules: GstRule[]; categoryRules: GstRule[]; defaultRule: GstRule };

export type GstSuggestion = { rate: number; why: string };

/** The template whose products the server gives no GST unless one is picked. */
const NO_GST_TEMPLATE = 'guest-house';

/** Lower case, punctuation to single spaces, padded so that only whole words match. */
function words(value: string | null | undefined): string {
  const cleaned = (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return cleaned ? ` ${cleaned} ` : '';
}

/** The matching rule: a longer keyword beats a shorter one, then the earlier rule. */
function match(text: string, rules: readonly GstRule[]): GstRule | null {
  const haystack = words(text);
  if (!haystack) return null;
  let best: { rule: GstRule; length: number } | null = null;
  for (const rule of rules) {
    for (const keyword of rule.keywords) {
      const needle = words(keyword).trim();
      if (!needle || ![needle, `${needle}s`, `${needle}es`].some((form) => haystack.includes(` ${form} `))) continue;
      const length = needle.split(' ').length;
      if (!best || length > best.length) best = { rule, length };
    }
  }
  return best?.rule ?? null;
}

/** What the server would give: by the item's name, then its category, then the standard rate. */
export function suggestGst(rules: GstRules | undefined, input: { name: string; category: string; template: string | null }): GstSuggestion | null {
  if (input.template === NO_GST_TEMPLATE) return { rate: 0, why: 'your shop’s set-up' };
  if (!rules) return null;
  const byName = match(input.name, rules.itemRules);
  if (byName) return { rate: byName.rate, why: byName.label };
  const byCategory = match(input.category, rules.itemRules) ?? match(input.category, rules.categoryRules);
  if (byCategory) return { rate: byCategory.rate, why: byCategory.label };
  return { rate: rules.defaultRule.rate, why: rules.defaultRule.label };
}
