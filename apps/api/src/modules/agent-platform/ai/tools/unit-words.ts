/** Ways the same unit is written, in English and Tamil. Each row is one unit. */
const SAME: readonly ReadonlySet<string>[] = [
  new Set(['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'கிலோ', 'கி']),
  new Set(['g', 'gm', 'gms', 'grm', 'gram', 'grams', 'கிராம்']),
  new Set(['l', 'lt', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters', 'லிட்டர்']),
  new Set(['ml', 'mls', 'millilitre', 'மில்லி']),
];
const COUNT = new Set(['pcs', 'pc', 'piece', 'pieces', 'nos', 'no', 'num', 'number', 'numbers', 'ea', 'each', 'unit', 'units', 'எண்ணிக்கை']);
/** Things counted one by one in a shop that keeps the product in pieces: a bunch of greens, a packet of biscuits. Never a box: it may hold many. */
const COUNTED = new Set(['கட்டு', 'kattu', 'bunch', 'bunches', 'pkt', 'pkts', 'packet', 'packets', 'பாக்கெட்', 'bottle', 'bottles', 'பாட்டில்']);

const word = (raw: string) => raw.normalize('NFC').trim().toLowerCase().replace(/\.+$/, '');

/** The product's own unit when what was written means it ("கிலோ" for KG, "piece" for pcs); otherwise the unit as written. */
export function stockUnitWord(written: string, stockUnit: string): string {
  const said = word(written);
  const stock = word(stockUnit);
  if (!said || !stock || said === stock) return stockUnit || written;
  if (SAME.some((unit) => unit.has(said) && unit.has(stock))) return stockUnit;
  if (COUNT.has(stock) && (COUNT.has(said) || COUNTED.has(said))) return stockUnit;
  return written;
}
