/** Ways the same unit is written, in English and Tamil, and as the codes on a GST bill (UNT, PAC, MLT). Each row is one unit. */
const SAME: readonly ReadonlySet<string>[] = [
  ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'கிலோ', 'கி'],
  ['g', 'gm', 'gms', 'grm', 'gram', 'grams', 'கிராம்'],
  ['l', 'lt', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters', 'லிட்டர்'],
  ['ml', 'mls', 'millilitre', 'millilitres', 'mlt', 'மில்லி'],
  ['pkt', 'pkts', 'packet', 'packets', 'pack', 'packs', 'pac', 'பாக்கெட்'],
  ['box', 'boxes', 'bx', 'பெட்டி'],
  ['ctn', 'ctns', 'carton', 'cartons'],
  ['case', 'cases'],
  ['bag', 'bags', 'மூட்டை'],
  ['btl', 'btls', 'bottle', 'bottles', 'பாட்டில்'],
  ['bunch', 'bunches', 'kattu', 'கட்டு'],
  ['dozen', 'dozens', 'doz', 'dz', 'டஜன்'],
  ['bundle', 'bundles', 'bdl'], ['roll', 'rolls', 'rol'], ['tray', 'trays'], ['tin', 'tins'], ['can', 'cans'], ['crate', 'crates'], ['jar', 'jars'], ['strip', 'strips'], ['set', 'sets'], ['pair', 'pairs', 'prs'], ['m', 'mtr', 'mtrs', 'metre', 'metres', 'meter', 'meters'],
].map((row) => new Set(row));
const COUNT = new Set(['pcs', 'pc', 'piece', 'pieces', 'nos', 'no', 'num', 'number', 'numbers', 'ea', 'each', 'unit', 'units', 'unt', 'எண்ணிக்கை']);
/** Things counted one by one in a shop that keeps the product in pieces: a bunch of greens, a packet of biscuits. Never a box: it may hold many. */
const COUNTED = new Set(['கட்டு', 'kattu', 'bunch', 'bunches', 'pkt', 'pkts', 'packet', 'packets', 'pack', 'packs', 'pac', 'பாக்கெட்', 'bottle', 'bottles', 'btl', 'btls', 'பாட்டில்']);
/** What may stand where a unit belongs and is none. */
const NOT_A_UNIT = new Set(['only', 'please', 'pls', 'ok', 'okay', 'sir', 'bro', 'qty', 'x', 'na', 'n/a', 'null', 'none', 'nil', '-', 'mattum']);
/** Weight and volume in their smallest unit (g, ml), by the row they are in. */
const SIZE: ReadonlyArray<{ row: number; family: 'weight' | 'volume'; size: number }> = [
  { row: 0, family: 'weight', size: 1000 },
  { row: 1, family: 'weight', size: 1 },
  { row: 2, family: 'volume', size: 1000 },
  { row: 3, family: 'volume', size: 1 },
];

const word = (raw: string) => raw.normalize('NFC').trim().toLowerCase().replace(/\.+$/, '');
const measure = (raw: string) => SIZE.find((m) => SAME[m.row]!.has(word(raw)));

/** The word written as a unit, or null when it is empty or no unit at all ("10 only"). */
export const unitSaid = (raw: string | null | undefined): string | null => (raw && word(raw) && !NOT_A_UNIT.has(word(raw)) ? raw.trim() : null);
/** A word known to be a unit, so a figure before it is surely a quantity. */
export const isUnitWord = (raw: string): boolean => COUNT.has(word(raw)) || SAME.some((unit) => unit.has(word(raw)));
export const isCountWord = (raw: string): boolean => COUNT.has(word(raw));
export const isMeasure = (raw: string): boolean => Boolean(measure(raw));
export const isDozen = (raw: string): boolean => SAME[11]!.has(word(raw));
/** Counted one by one: "10 packets" of a product kept in pieces is 10, and "10 nos" of one kept in packets is 10. */
export const isOneByOne = (said: string, stock: string): boolean =>
  (COUNT.has(word(stock)) && (COUNT.has(word(said)) || COUNTED.has(word(said)))) || (COUNTED.has(word(stock)) && COUNT.has(word(said)));

/** Two spellings of one unit. */
export function sameUnit(a: string, b: string): boolean {
  const [x, y] = [word(a), word(b)];
  return x === y || (COUNT.has(x) && COUNT.has(y)) || SAME.some((unit) => unit.has(x) && unit.has(y));
}

/** How many of `small` one `big` holds, for weight and volume ("kg" to "g" is 1000); null for anything else. */
export function measureRatio(big: string, small: string): number | null {
  const [b, s] = [measure(big), measure(small)];
  return b && s && b.family === s.family ? b.size / s.size : null;
}

/** The product's own unit when what was written means it ("கிலோ" for KG, "piece" for pcs); otherwise the unit as written. */
export function stockUnitWord(written: string, stockUnit: string): string {
  const said = word(written);
  const stock = word(stockUnit);
  if (!said || !stock || said === stock) return stockUnit || written;
  if (SAME.some((unit) => unit.has(said) && unit.has(stock))) return stockUnit;
  if (COUNT.has(stock) && (COUNT.has(said) || COUNTED.has(said))) return stockUnit;
  return written;
}
