import { MAX_READING_LINES } from '../reading/reading.types';

/** One line of an items list as the person typed it. A figure that was not clearly given is null, never guessed. */
export type ItemLine = { name: string; quantity: number | null; unit: string | null; rate: number | null; code: null };

export type ParsedItems = { lines: ItemLine[]; truncated: boolean };

const BULLET = /^\s*(?:[-•*·]|\d{1,3}[.)])\s+/;
const NUMBER = String.raw`\d+(?:\.\d+)?`;
// A unit in any script: "bags", "கிலோ".
const UNIT = String.raw`\p{L}[\p{L}\p{M}.]{0,11}`;
const QUANTITY = new RegExp(`^(${NUMBER})\\s*(${UNIT})?$`, 'u');
const MONEY = new RegExp(`^(?:rs\\.?|₹|inr)?\\s*(${NUMBER})\\s*(?:/-|only)?$`, 'i');
// "Rice 5kg x 10 bags @ 380": a space before the x, so "Max 5" is never split.
const TIMES = new RegExp(`^(.+?)(?:\\s+x|\\s*×)\\s*(${NUMBER})\\s*(${UNIT})?(?:\\s*(?:@|\\bat\\b)\\s*(?:rs\\.?|₹|inr)?\\s*(${NUMBER}))?\\s*(?:/-)?$`, 'iu');

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const unitOf = (raw: string | undefined) => (raw ? raw.replace(/\.$/, '').toLowerCase() : null);

function line(name: string, quantity: number | null = null, unit: string | null = null, rate: number | null = null): ItemLine {
  return { name: clean(name).slice(0, 200), quantity, unit, rate, code: null };
}

/**
 * Reads the items a person typed into the purchase order form, one per line. Two shapes are understood:
 *
 *   Basmati rice 5kg, 10 bags, 380        name, quantity (with a unit if given), rate
 *   Basmati rice 5kg x 10 bags @ 380      name x quantity, optionally @ rate
 *
 * Anything else on a line (a name alone, a shape that does not fit) is kept whole as the name with no quantity, so the draft says
 * "the quantity is missing" and the person fixes it, instead of this guessing a figure. Bullets and numbering are ignored.
 * The names are matched to the company's products afterwards by the same code that matches a photo of a list.
 */
export function parseItemLines(text: unknown, max: number = MAX_READING_LINES): ParsedItems {
  if (typeof text !== 'string') return { lines: [], truncated: false };
  const lines: ItemLine[] = [];
  let truncated = false;
  for (const raw of text.split(/[\r\n]+/)) {
    const content = raw.replace(BULLET, '').trim();
    if (!content) continue;
    if (lines.length >= max) {
      truncated = true;
      break;
    }
    lines.push(parseOne(content));
  }
  return { lines, truncated };
}

function parseOne(content: string): ItemLine {
  if (/[,|\t]/.test(content)) {
    const parts = content.split(/\s*[,|\t]\s*/).map((p) => p.trim());
    const qty = parts[1] ? QUANTITY.exec(parts[1]) : null;
    if (parts.length >= 2 && parts.length <= 3 && parts[0] && qty) {
      const rate = parts[2] === undefined ? null : MONEY.exec(parts[2]);
      // A third part that is not a price makes the whole line unclear: kept as a name, not half read.
      if (parts[2] === undefined || rate) return line(parts[0], Number(qty[1]), unitOf(qty[2]), rate ? Number(rate[1]) : null);
    }
    return line(content);
  }
  const times = TIMES.exec(content);
  if (times) return line(times[1]!, Number(times[2]), unitOf(times[3]), times[4] ? Number(times[4]) : null);
  return line(content);
}
