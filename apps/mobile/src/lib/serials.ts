/**
 * Serial numbers on a stock line (mobile 3.4, V1): one per unit of a serial-numbered product, trimmed, never twice.
 * As on the server, letter case does not tell two serials apart. Coming in (a receipt) they are new; going out they
 * are serials in stock.
 */
export function cleanSerial(value: string): string {
  return value.trim();
}

/** The most serials in stock the server lists at once: past that, the list may be incomplete. */
const STOCK_LIST_LIMIT = 500;

const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

/** Adds a scanned or typed serial; the reason when it cannot be added. */
export function addSerial(list: string[], value: string, max: number | null, inStock?: ReadonlySet<string>): { list: string[]; problem: string | null } {
  let serial = cleanSerial(value);
  if (!serial) return { list, problem: null };
  if (list.some((s) => same(s, serial))) return { list, problem: `${serial} is already on this line.` };
  if (inStock && !inStock.has(serial)) {
    // Written as the stock has it. A list that may be cut short is left to the server.
    const held = [...inStock].find((s) => same(s, serial));
    if (held) serial = held;
    else if (inStock.size < STOCK_LIST_LIMIT) return { list, problem: `${serial} is not in stock here.` };
  }
  if (max !== null && list.length >= max) return { list, problem: `This line needs ${max} serial${max === 1 ? '' : 's'}; remove one first.` };
  return { list: [...list, serial], problem: null };
}

/** How many serials a quantity needs: a whole number of units, else null (a serial-numbered product is counted in units). */
export function serialsNeeded(quantity: string | number): number | null {
  const n = typeof quantity === 'number' ? quantity : Number(String(quantity).trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** The problem with a line's serials, or null when they match its quantity. */
export function serialProblem(label: string, quantity: string | number, serials: string[]): string | null {
  const needed = serialsNeeded(quantity);
  if (needed === null) return `${label}: a serial-numbered product is counted in whole units.`;
  if (serials.length !== needed) return `${label}: scan ${needed} serial${needed === 1 ? '' : 's'} (${serials.length} so far).`;
  if (new Set(serials.map((s) => s.toUpperCase())).size !== serials.length) return `${label}: a serial is listed twice.`;
  return null;
}

/**
 * A counted line's serials (stock counts): one per unit of the difference, the serials missing when short (going out
 * of stock) or found when over (coming in); null when the count matches, or the system quantity is hidden (null).
 */
export function countSerials(expected: number | null, counted: number): { quantity: number; mode: 'in' | 'out' } | null {
  if (expected === null) return null;
  const diff = Math.round((counted - expected) * 1000) / 1000;
  if (diff === 0) return null;
  return { quantity: Math.abs(diff), mode: diff < 0 ? 'out' : 'in' };
}
