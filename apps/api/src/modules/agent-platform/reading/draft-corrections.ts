import { isSale, type DraftAction, type DraftEdit } from './reading-draft';

/**
 * Corrections to a waiting list draft, said the way people say them on WhatsApp: "3 qty 20", "remove 5", "line 2 is
 * Parle-G 100g", "4 rate 45". Understood in code, with no AI call: each step is exactly one draft edit, so what the
 * person said is what changes. Anything that is not clearly one of these returns null and goes to the assistant as an
 * ordinary message; a message that is only partly understood is never half applied.
 */
export type CorrectionStep = DraftEdit | { op: 'name_is'; line: number; text: string } | { op: 'condition_all'; value: string };

const LINE = String.raw`(?:line\s*|item\s*|no\.?\s*|#)?`;
const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)`;
const WORD = String.raw`\p{L}[\p{L}\p{M}.]{0,11}`;
const LIST = String.raw`(\d+(?:\s*(?:,|and|&|\+)\s*\d+|\s+\d+)*)`;
const MONEY = String.raw`(?:rs\.?\s*|₹\s*|inr\s*)?`;

const num = (raw: string): number => Number(raw.replace(/,/g, ''));
const lines = (raw: string): number[] => (raw.match(/\d+/g) ?? []).map(Number);

/** Words after a quantity that are not a unit ("3 qty 20 please"). */
const NOT_A_UNIT = new Set(['please', 'pls', 'only', 'ok', 'okay', 'thanks', 'thx', 'now', 'to', 'is']);

type Rule = (text: string, action: DraftAction) => CorrectionStep[] | null;

const RULES: Rule[] = [
  // First, so "line 3 is expired" is not read as "line 3 is the product expired". An unused stock return: "2 damaged", "3 is expired", "all good", "4 gi 12" (which issue a line came from)
  (t, action) => {
    if (action !== 'gi_return') return null;
    const all = /^all\s*(?:are\s+|is\s+)?(good|opened|open|damaged|expired)$/i.exec(t);
    if (all) return [{ op: 'condition_all', value: all[1]! }];
    const one = new RegExp(`^${LINE}(\\d+)\\s*(?:is\\s*|=|:)?\\s*(good|opened|open|damaged|damage|broken|expired)$`, 'i').exec(t);
    if (one) return [{ op: 'set', line: Number(one[1]), field: 'condition', value: one[2]! }];
    const gi = new RegExp(`^${LINE}(\\d+)\\s*(?:on\\s+)?gi\\s*[-#:]?\\s*(\\d[\\w-]*)$`, 'i').exec(t);
    return gi ? [{ op: 'set', line: Number(gi[1]), field: 'giRef', value: `GI-${gi[2]}` }] : null;
  },
  // "3 qty 20", "line 3 quantity 20 kg", "3 qty to 20", "qty of 3 is 20"
  (t) => {
    const m = new RegExp(`^${LINE}(\\d+)\\s*(?:qty|quantity|qnty|q)\\.?\\s*(?:to|=|:|is)?\\s*${NUM}(?:\\s*(${WORD}))?$`, 'iu').exec(t) ?? new RegExp(`^(?:change\\s+)?(?:qty|quantity)\\s*(?:of|for)?\\s*${LINE}(\\d+)\\s*(?:to|=|:|is)?\\s*${NUM}(?:\\s*(${WORD}))?$`, 'iu').exec(t);
    if (!m) return null;
    const steps: CorrectionStep[] = [{ op: 'set', line: Number(m[1]), field: 'quantity', value: num(m[2]!) }];
    const unit = m[3]?.toLowerCase();
    if (unit && !NOT_A_UNIT.has(unit)) steps.push({ op: 'set', line: Number(m[1]), field: 'unit', value: unit });
    return steps;
  },
  // "3 is 20", "3 is 20 bags" (figures after "is": the quantity, with its unit when one follows)
  (t) => {
    const m = new RegExp(`^${LINE}(\\d+)\\s*(?:=|:|is)\\s*${NUM}(?:\\s*(${WORD}))?$`, 'iu').exec(t);
    if (!m) return null;
    const steps: CorrectionStep[] = [{ op: 'set', line: Number(m[1]), field: 'quantity', value: num(m[2]!) }];
    const unit = m[3]?.toLowerCase();
    if (unit && !NOT_A_UNIT.has(unit)) steps.push({ op: 'set', line: Number(m[1]), field: 'unit', value: unit });
    return steps;
  },
  // "4 rate 45", "4 buying 45", "4 price ₹45", "4 selling 60", "4 mrp 60"
  (t, action) => {
    const m = new RegExp(`^${LINE}(\\d+)\\s*(rate|price|buying|buy|cost|selling|sell|sp|mrp)\\s*(?:to|=|:|is)?\\s*${MONEY}${NUM}$`, 'i').exec(t);
    if (!m) return null;
    const word = m[2]!.toLowerCase();
    const selling = ['selling', 'sell', 'sp', 'mrp'].includes(word) || (word === 'price' && action === 'add_products');
    // On a sale the line's price is the rate, whatever the person calls it.
    return [{ op: 'set', line: Number(m[1]), field: action === 'price_change' || (selling && !isSale(action)) ? 'sellingPrice' : 'rate', value: num(m[3]!) }];
  },
  // "5 pack 12" (12 in one of the unit written), "5 expiry 12/2027"
  (t) => {
    const m = new RegExp(`^${LINE}(\\d+)\\s*pack\\s*(?:of|to|=|:|is)?\\s*${NUM}$`, 'i').exec(t);
    if (m) return [{ op: 'set', line: Number(m[1]), field: 'pack', value: num(m[2]!) }];
    const date = new RegExp(`^${LINE}(\\d+)\\s*(?:exp|expiry|expires)\\.?\\s*(?:date\\s*)?(?:to|=|:|is)?\\s*(\\S[^\\n]{3,19})$`, 'i').exec(t);
    return date ? [{ op: 'set', line: Number(date[1]), field: 'expiry', value: date[2]! }] : null;
  },
  // "5 unit kg"
  (t) => {
    const m = new RegExp(`^${LINE}(\\d+)\\s*unit\\s*(?:to|=|:|is)?\\s*(${WORD})$`, 'iu').exec(t);
    return m ? [{ op: 'set', line: Number(m[1]), field: 'unit', value: m[2]!.toLowerCase() }] : null;
  },
  // "remove 5", "delete lines 2 and 4", "drop 3, 5", "leave out 7"
  (t) => {
    const m = new RegExp(`^(?:remove|delete|drop|skip|ignore|leave\\s*out|cancel)\\s+(?:lines?\\s*|items?\\s*|#)?${LIST}$`, 'i').exec(t);
    return m ? lines(m[1]!).map((line): CorrectionStep => ({ op: 'remove', line })) : null;
  },
  // "keep 5", "restore 5", "add back 5" (a line that was left out, such as one crossed out on the paper)
  (t) => {
    const m = new RegExp(`^(?:keep|restore|add\\s*back|include)\\s+(?:lines?\\s*|items?\\s*|#)?${LIST}$`, 'i').exec(t);
    return m ? lines(m[1]!).map((line): CorrectionStep => ({ op: 'restore', line })) : null;
  },
  // "ok 3", "confirm 3 and 4", "3 is correct", "all ok"
  (t) => {
    const all = /^(?:all\s+(?:ok|okay|correct|right)|confirm\s+all|all\s+good)$/i.test(t);
    if (all) return [{ op: 'confirm' }];
    const m = new RegExp(`^(?:ok|okay|confirm|correct|right|yes)\\s+(?:lines?\\s*|items?\\s*|#)?${LIST}$`, 'i').exec(t) ?? new RegExp(`^${LINE}${LIST}\\s+(?:is\\s+)?(?:ok|okay|correct|right)$`, 'i').exec(t);
    return m ? lines(m[1]!).map((line): CorrectionStep => ({ op: 'confirm', line })) : null;
  },
  // "line 2 is Parle-G 100g", "2: Parle-G 100g", "item 2 = Parle-G 100g" (a name, not a figure)
  (t) => {
    const m = new RegExp(`^${LINE}(\\d+)\\s*(?:is|=|:|->|→)\\s*(.*[^\\d\\s.,].*)$`, 'i').exec(t);
    if (!m) return null;
    const text = m[2]!.trim();
    return text.length >= 2 && text.length <= 80 ? [{ op: 'name_is', line: Number(m[1]), text }] : null;
  },
  // "same price" / "selling price same as buying price"
  (t) => (/^(?:same\s+price|selling\s*(?:price)?\s*(?:same|=)\s*(?:as\s*)?(?:buying|purchase)(?:\s*price)?|price\s+same\s+as\s+(?:buying|purchase))$/i.test(t) ? [{ op: 'selling_price_same_as_purchase' }] : null),
  // "add new products", "add the new ones"
  (t) => (/^add\s+(?:the\s+)?new\s+(?:products?|items?|ones)$/i.test(t) ? [{ op: 'add_new_products' }] : null),
  // "supplier Ravi Traders", "supplier: Ravi"
  (t) => {
    const m = /^supplier\s*(?:is|=|:)?\s*(.{2,60})$/i.exec(t);
    return m ? [{ op: 'header', field: 'supplier', value: m[1]!.trim() }] : null;
  },
  // "reason damaged", "order SO-12", "receipt GR-5"
  (t) => {
    const m = /^reason\s*(?:is|=|:)?\s*(.{2,40})$/i.exec(t);
    return m ? [{ op: 'header', field: 'reason', value: m[1]!.trim() }] : null;
  },
  (t, action) => {
    if (action !== 'delivery_note' && action !== 'supplier_bill' && action !== 'supplier_return') return null;
    // "receive now": a supplier bill whose goods are not received yet.
    if (action === 'supplier_bill' && /^(?:receive(?:\s+(?:the\s+)?goods)?(?:\s+now)?|new\s+(?:goods\s+)?receipt)$/i.test(t)) return [{ op: 'header', field: 'document', value: 'new' }];
    const m = /^(?:(?:sales\s+)?order|(?:goods\s+)?receipt|against)\s*(?:is|=|:|no\.?|number|#)?\s*([A-Za-z]{0,8}[-/]?\d[\w/-]*)$/i.exec(t);
    return m ? [{ op: 'header', field: 'document', value: m[1]! }] : null;
  },
  // "location Main", "storage Main", "storage location is Main", "update storage to Main", "change the location to
  // Main", "store it in Main", "keep them in Main", "move them to Main"
  (t) => {
    const m =
      /^(?:(?:please\s+)?(?:update|change|set|make|switch)\s+(?:the\s+)?)?(?:storage\s+location|store\s+location|storage|location)\s*(?:to|as|is|=|:|->|→)?\s*(?:the\s+)?(.{1,40})$/i.exec(t) ??
      /^(?:store|keep|put|move)\s+(?:(?:it|them|these|those|all(?:\s+of\s+them)?)\s+)?(?:in|at|to|into)\s+(?:the\s+)?(.{1,40})$/i.exec(t);
    const value = m?.[1]?.trim().replace(/[.!]+$/, '');
    return value ? [{ op: 'header', field: 'location', value }] : null;
  },
  // "record opening stock" on a product list
  (t, action) => {
    if (action !== 'add_products') return null;
    if (/^(?:record|add|include)\s+(?:the\s+)?(?:quantities\s+as\s+)?(?:opening\s+)?stock$/i.test(t)) return [{ op: 'record_opening_stock', value: true }];
    return /^(?:no|without|skip|remove)\s+(?:the\s+)?(?:opening\s+)?stock$/i.test(t) ? [{ op: 'record_opening_stock', value: false }] : null;
  },
  // "approver Ravi", "approved by Ravi"
  (t) => {
    const m = /^(?:approver|approved?\s*by)\s*(?:is|=|:)?\s*(.{2,60})$/i.exec(t);
    return m ? [{ op: 'header', field: 'approver', value: m[1]!.trim() }] : null;
  },
  // "customer Kumar Stores", "customer: Kumar"
  (t) => {
    const m = /^customer\s*(?:is|=|:)?\s*(.{2,60})$/i.exec(t);
    return m ? [{ op: 'header', field: 'customer', value: m[1]!.trim() }] : null;
  },
  // A goods issue's purpose: "purpose production", "for maintenance", "reason: damage"
  (t, action) => {
    if (action !== 'goods_issue') return null;
    const m = /^(?:purpose|reason|for)\s*(?:is|=|:)?\s*(sales\s*order|production|maintenance|transfer|damage|others?)$/i.exec(t);
    return m ? [{ op: 'header', field: 'reason', value: m[1]!.replace(/^others$/i, 'Others') }] : null;
  },
  // "date 12/12/2026", "date 2026-12-12"
  (t) => {
    const iso = /^date\s*(?:is|=|:)?\s*(\d{4})-(\d{2})-(\d{2})$/i.exec(t);
    if (iso) return [{ op: 'header', field: 'date', value: `${iso[1]}-${iso[2]}-${iso[3]}` }];
    const dmy = /^date\s*(?:is|=|:)?\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/i.exec(t);
    if (!dmy) return null;
    const year = dmy[3]!.length === 2 ? `20${dmy[3]}` : dmy[3]!;
    return [{ op: 'header', field: 'date', value: `${year}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}` }];
  },
];

/** The steps the message says, one per line or `;`; null unless every part is understood. */
export function parseCorrections(text: string, action: DraftAction): CorrectionStep[] | null {
  const parts = text
    .split(/[\n;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length || parts.length > 12) return null;
  const steps: CorrectionStep[] = [];
  for (const part of parts) {
    let found: CorrectionStep[] | null = null;
    for (const rule of RULES) {
      found = rule(part, action);
      if (found) break;
    }
    if (!found) return null;
    steps.push(...found);
  }
  return steps;
}

/** "edit" or "edit #12": the person wants to change the draft and has not said how. */
export const EDIT_WORD = /^\s*edit(?:\s+#?(\d+))?\s*$/i;

/** What to say to someone who tapped Edit: the short list of things they can write. */
export const EDIT_HELP =
  '✏️ Tell me what to change, for example:\n' +
  '• *3 qty 20*: line 3 quantity 20\n' +
  '• *4 rate 45*: line 4 rate ₹45\n' +
  '• *remove 5* (or *keep 5* to put it back)\n' +
  '• *line 2 is Parle-G 100g*: line 2 is that product\n' +
  '• *ok 3*: line 3 is right\n' +
  '• For returned stock: *2 damaged*, *all good*, *3 gi 12*. For a goods issue: *purpose production*\n' +
  'Send several on separate lines. Or just say it in your own words.';
