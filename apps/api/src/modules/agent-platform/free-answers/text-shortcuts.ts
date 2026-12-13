import { normalizeQuestion } from './normalize';

/**
 * Typed questions answered from live data, English and Hindi in English letters. The WHOLE message must be one of
 * these shapes: an extra word (a store, a date, a second question) sends it to the AI, which can use it.
 */
export type TextShortcut =
  | { key: 'stock_of'; product: string }
  | { key: 'sales'; period: SalesPeriod }
  | { key: 'top_selling'; days: 7 | 30 }
  | { key: 'low_stock' | 'unpaid' | 'overdue' };

export type SalesPeriod = 'today' | 'yesterday' | 'week' | 'month' | 'last_month';

const PERIOD = '(today|todays|yesterday|yesterdays|this week|this weeks|this month|this months|last month|last months)';
const PERIODS: Record<string, SalesPeriod> = {
  today: 'today',
  todays: 'today',
  aaj: 'today',
  yesterday: 'yesterday',
  yesterdays: 'yesterday',
  kal: 'yesterday',
  'this week': 'week',
  'this weeks': 'week',
  'this month': 'month',
  'this months': 'month',
  'last month': 'last_month',
  'last months': 'last_month',
};

/** Politeness and "show me" in front of a question say nothing about it. */
const LEAD = /^(?:(?:please|pls|plz|kindly|bhai|sir) )?(?:(?:can you )?(?:show me|show|tell me|give me|check) )?(?:(?:what is|whats|what are) )?(?:(?:the|my|our) )?/;
const TAIL = / (?:please|pls|plz|bhai|sir|batao|bata do|dikhao)$/;

const SALES: RegExp[] = [
  new RegExp(`^${PERIOD} (?:total )?(?:sales|sale|revenue)$`),
  new RegExp(`^(?:total )?(?:sales|sale|revenue) (?:for )?${PERIOD}$`),
  new RegExp(`^how much (?:did we|have we|did i) (?:sell|sold) ${PERIOD}$`),
  /^(aaj|kal) (?:ki|ka) (?:total )?(?:sales|sale|bikri)(?: kitni (?:hai|hui|thi)| kitna (?:hai|hua|tha)| kya hai)?$/,
  /^(aaj|kal) (?:kitni|kitna) (?:sales|sale|bikri) (?:hui|hua|thi|tha|hai)$/,
];

const FIXED: Array<[RegExp, 'low_stock' | 'unpaid' | 'overdue']> = [
  [/^(?:low stock (?:items|products|report|list)|what is low(?: in stock| on stock)?|whats low(?: in stock| on stock)?|(?:which )?(?:items|products) (?:are )?(?:running low|low in stock)|which items are low|what is running low|kya kam hai|(?:kaunsa|konsa|kis) (?:stock|item|maal) kam hai)$/, 'low_stock'],
  [/^(?:who owes (?:me|us)(?: money)?|unpaid invoices|pending payments from customers|(?:kiska|kis ka) (?:paisa|payment) (?:baki|pending) hai)$/, 'unpaid'],
  [/^(?:overdue (?:invoices|payments|list)|show overdue(?: invoices)?)$/, 'overdue'],
];

const TOP = /^(?:top selling|best selling|best sellers?|top sellers?)(?: items| products)?(?: (this week|this month))?$/;

const STOCK_OF: RegExp[] = [
  /^(?:current |available )?stock (?:of|for) (.+)$/,
  /^how much stock (?:of|for) (.+?)(?: do we have| is there| is left| left)?$/,
  /^how (?:much|many) (.+?) (?:do we have|do i have|are in stock|is in stock|in stock|left in stock)$/,
  /^(.+?) (?:ka|ke|ki) stock(?: kitna hai| kya hai| hai)?$/,
  /^(.+?) stock (?:kitna|kitni) (?:hai|bacha hai)$/,
  /^(.+?) (?:kitna|kitne|kitni) stock (?:mein )?(?:hai|bacha hai)$/,
];

/**
 * Words a product name asked this way does not contain: they refer back to the chat ("it"), ask about everything,
 * or add a store, a date or a measure that the one-product answer would ignore.
 */
const NOT_A_PRODUCT = new Set(
  ('a all an and any are at available current dead do each every everything from has have how i in is it item items last left low many money month much my of on or our ' +
    'product products sales sell slow sold stock store that the them these they this those today total us value warehouse we week what worth yesterday your ' +
    'customer customers supplier suppliers invoice invoices order orders bill bills iska uska inka unka ye yeh wo woh sab kitna kya hai').split(' '),
);

export function parseTextShortcut(text: string): TextShortcut | null {
  if (text.length > 80) return null;
  const question = normalizeQuestion(text).replace(TAIL, '');
  const core = question.replace(LEAD, '');
  if (!core) return null;

  for (const pattern of SALES) {
    const match = pattern.exec(core);
    if (match) return { key: 'sales', period: PERIODS[match[1]!]! };
  }
  for (const [pattern, key] of FIXED) if (pattern.test(core) || pattern.test(question)) return { key };
  const top = TOP.exec(core);
  if (top) return { key: 'top_selling', days: top[1] === 'this week' ? 7 : 30 };

  for (const pattern of STOCK_OF) {
    const product = pattern.exec(core)?.[1]?.replace(/^(?:the|our|my) /, '');
    if (!product) continue;
    const words = product.split(' ');
    if (words.length > 4 || product.length > 40 || words.some((w) => NOT_A_PRODUCT.has(w))) return null;
    return { key: 'stock_of', product };
  }
  return null;
}
