/**
 * Client mirror of the API's GST-by-category matcher
 * (apps/api/src/common/gst/category-gst-rules.ts). The rule tables come from
 * GET /products/gst-category-rules, so only the matching lives here; keep the
 * order in step with the API:
 *   1. item rules against the item name, 2. item rules against the category,
 *   3. category rules against the category, 4. the default (18%).
 * Within a step a multi-word keyword beats a single word, then table order.
 */

export type GstRule = {
  id: string;
  rate: number;
  label: string;
  keywords: readonly string[];
  note?: string;
};

export type GstCategoryRules = {
  effectiveFrom: string;
  slabs: number[];
  disclaimer: string;
  itemRules: GstRule[];
  categoryRules: GstRule[];
  defaultRule: GstRule;
};

export type GstSuggestion = {
  rate: number;
  ruleId: string;
  label: string;
  reason: string;
  source: 'item' | 'category' | 'default';
};

function normalize(value: string | null | undefined): string {
  const words = (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return words ? ` ${words} ` : '';
}

function contains(text: string, keyword: string): boolean {
  const kw = normalize(keyword).trim();
  if (!kw || !text) return false;
  return [kw, `${kw}s`, `${kw}es`].some((form) => text.includes(` ${form} `));
}

export function matchGstRule(
  text: string | null | undefined,
  rules: readonly GstRule[],
): { rule: GstRule; keyword: string } | null {
  const normalized = normalize(text);
  if (!normalized) return null;
  let best: { rule: GstRule; keyword: string; words: number } | null = null;
  for (const rule of rules) {
    for (const keyword of rule.keywords) {
      if (!contains(normalized, keyword)) continue;
      const words = normalize(keyword).trim().split(' ').length;
      if (!best || words > best.words) best = { rule, keyword, words };
    }
  }
  return best ? { rule: best.rule, keyword: best.keyword } : null;
}

export function suggestGstRate(
  rules: GstCategoryRules,
  input: { category?: string | null; description?: string | null },
): GstSuggestion {
  const category = (input.category ?? '').trim();
  const byName = matchGstRule(input.description, rules.itemRules);
  if (byName) {
    const { rule, keyword } = byName;
    return { rate: rule.rate, ruleId: rule.id, label: rule.label, reason: `Item name contains "${keyword}"`, source: 'item' };
  }
  const byCategory = matchGstRule(category, rules.itemRules) ?? matchGstRule(category, rules.categoryRules);
  if (byCategory) {
    const { rule } = byCategory;
    return { rate: rule.rate, ruleId: rule.id, label: rule.label, reason: `Category "${category}"`, source: 'category' };
  }
  const fallback = rules.defaultRule;
  return { rate: fallback.rate, ruleId: fallback.id, label: fallback.label, reason: 'No rule matched; standard rate', source: 'default' };
}

/** "18% — Electronics (suggested from the category)" */
export function gstSuggestionHint(suggestion: GstSuggestion): string {
  const why =
    suggestion.source === 'item'
      ? 'suggested from the item name'
      : suggestion.source === 'category'
        ? 'suggested from the category'
        : 'no category rule matched';
  return `${suggestion.rate}% — ${suggestion.label} (${why})`;
}
