import { matchProduct, type ProductCandidate } from '@/common/matching/name-matching';
import { activeLines, ownProductsOnly, type DraftEdit, type DraftLine, type ReadingDraft } from './reading-draft';
import { saidNumber } from '../ai/tools/said-values';
import { isUnitWord } from '@/modules/units/unit-words';

/**
 * Changes to a waiting list said by the product's name ("blue pen 20", "remove eraser", "eraser vendam"), beside the ones said by
 * line number (draft-corrections.ts). Pure; null when the message is not surely one of these.
 */
const NUM = String.raw`(?:₹|rs\.?\s*)?(\d[\d,]*(?:\.\d+)?)`;
const UNIT = String.raw`(?:\s*(?!(?:kar|kardo|karo|podu|panni?du|please|pls|only|mattum)\b)([\p{L}\p{M}]{1,15}))?`;
const TAIL = String.raw`(?:\s+(?:kar\s*do|kardo|karo|podu|panni?du|please|pls|only|mattum))*`;
const REMOVE = [/^(?:remove|delete|drop|leave\s+out|skip|take\s+out)\s+(?:the\s+)?(.{2,60})$/i, /^(.{2,60}?)\s+(?:vendam|venda|வேண்டாம்|nahi(?:\s+chahiye)?|hatao|hata\s+do|remove|not\s+needed)$/i];
const BY_LINE = new RegExp(`^(?:line\\s*)?(\\d{1,3})\\s+(?:ka|ku|la|to)\\s+${NUM}${UNIT}${TAIL}$`, 'iu');
const RATE = new RegExp(`^(.{2,60}?)\\s+(?:rate|price|cost|vilai|daam)\\s*(?:is|=|:|to)?\\s*${NUM}${TAIL}$`, 'iu');
const QUANTITY = new RegExp(`^(.{2,60}?)\\s+(?:qty|quantity|=|:|to|is|ka|ku)?\\s*${NUM}${UNIT}${TAIL}$`, 'iu');

function lineNamed(draft: ReadingDraft, said: string): DraftLine | null {
  const lines = activeLines(draft);
  const pool: ProductCandidate[] = lines.map((l) => ({ id: String(l.index), productCode: /\(([^()]+)\)\s*$/.exec(l.label ?? '')?.[1] ?? '', description: (l.label ?? l.name).replace(/\s*\([^()]+\)\s*$/, ''), uom: '', gstRate: 0 }));
  const match = matchProduct({ name: said }, pool, []);
  // Every word said must be on the line, give or take a slip: "red pen" is not the blue pen, even when it is the only pen here.
  const id = match.productId ?? match.onlyFit ?? match.closest;
  return lines.find((l) => String(l.index) === id) ?? null;
}

/** The quantity, with the unit said behind it; null when the word behind it is no unit (the message says something else). */
function quantityEdits(line: number, value: string, unit: string | undefined): DraftEdit[] | null {
  if (unit && !isUnitWord(unit)) return null;
  return [{ op: 'set', line, field: 'quantity', value: saidNumber(value)! }, ...(unit ? [{ op: 'set' as const, line, field: 'unit' as const, value: unit }] : [])];
}

export function namedCorrection(draft: ReadingDraft, text: string): DraftEdit[] | null {
  const said = text.trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  if (said.length > 90 || /[?？\n]/.test(text)) return null;
  for (const pattern of REMOVE) {
    const line = pattern.exec(said)?.[1];
    const named = line && lineNamed(draft, line);
    if (named) return [{ op: 'remove', line: named.index }];
  }
  const byLine = BY_LINE.exec(said);
  if (byLine && activeLines(draft).some((l) => l.index === Number(byLine[1]))) return quantityEdits(Number(byLine[1]), byLine[2]!, byLine[3]);
  const rate = RATE.exec(said);
  const rated = rate && lineNamed(draft, rate[1]!);
  if (rated) return [{ op: 'set', line: rated.index, field: draft.action === 'price_change' ? 'sellingPrice' : 'rate', value: saidNumber(rate[2])! }];
  const quantity = QUANTITY.exec(said);
  const counted = quantity && lineNamed(draft, quantity[1]!);
  // "blue pen 20": the figure may belong to the name ("atta 5"), so a name that holds it is left to the assistant.
  if (counted && !(counted.label ?? counted.name).includes(quantity[2]!)) return quantityEdits(counted.index, quantity[2]!, quantity[3]);
  return null;
}

const ADD_NEW = /^(?:(?:yes|ok|haan|ama|please|pls)[,\s]+)?(?:add(?:\s+(?:it|this|them|all|these))?(?:\s+as)?(?:\s+(?:a\s+)?new)?(?:\s+(?:products?|items?))?|new(?:\s+(?:products?|items?))?|naya|pudhusu|puthusu)\s*[.!]*$/i;

/**
 * The answer to "which product is this?": the code or name of a product for each open line, one per line ("SPI-01", or
 * "SPI-01 kadugu" above "SPI-02 manjal"), or "add it as new". Null when the message says anything besides products.
 */
export function openLineAnswer(draft: ReadingDraft, text: string, products: readonly ProductCandidate[]): DraftEdit[] | null {
  const open = activeLines(draft).filter((l) => !l.productId && !l.isNew);
  if (!open.length || draft.action === 'add_products') return null;
  if (ADD_NEW.test(text.trim())) return ownProductsOnly(draft.action) || draft.mayAddProducts === false ? null : [{ op: 'add_new_products' }];
  const answers = text.split(/\n|,(?=\s*\p{L})/u).map((a) => a.trim()).filter(Boolean);
  if (answers.length > open.length || answers.some((a) => a.length > 80 || /[?？]/.test(a))) return null;
  const edits: DraftEdit[] = [];
  const left = [...open];
  for (const answer of answers) {
    const match = matchProduct({ name: answer }, products, []);
    const product = products.find((p) => p.id === (match.productId ?? match.onlyFit));
    if (!product) return null;
    // Which open line it answers: the one whose own words it repeats, or the one that offered it, else the next one asked about.
    const words = (line: DraftLine) => line.name.toLowerCase();
    const at = Math.max(0, left.findIndex((l) => answer.toLowerCase().includes(words(l)) || l.suggestions.some((s) => s.id === product.id)));
    const [line] = left.splice(at, 1);
    edits.push({ op: 'use_product', line: line!.index, productId: product.id, label: `${product.description} (${product.productCode})` });
  }
  return edits.length ? edits : null;
}
