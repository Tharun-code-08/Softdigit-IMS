import { isCommonWord, isIndic, mayName, soundKey, soundsAlike } from './sound';

/** Matching: at or above this a line is taken as that product; below it a person picks. */
export const AUTO_MATCH = 0.9;
/** Below this no product is even suggested. */
export const SUGGEST_MATCH = 0.55;

/**
 * Matching what a bill, a handwritten note or a list says to our records (shared by the WhatsApp document engine and
 * the chat assistant's photo reading, so both learn and match the same way). Pure functions: the service loads the
 * candidates (one company's products, aliases and parties) and these score them. Scores run 0 to 1; AUTO_MATCH and above is taken as a match,
 * anything lower is left for a person to pick.
 */

export type ProductCandidate = { id: string; productCode: string; description: string; uom: string; gstRate: number; barcodes?: string[] };
export type AliasRow = { supplierKey: string; aliasKey: string; productId: string };
export type MatchMethod = 'code' | 'barcode' | 'alias' | 'name' | 'none' | 'manual';
export type ProductMatch = {
  productId: string | null;
  score: number;
  method: MatchMethod;
  /** The best few, for a person to choose from. */
  suggestions: Array<{ productId: string; score: number; label: string }>;
  /**
   * The only product that has every word that was said ("ruler" where one ruler is sold). A person typing means it; on a
   * bill it is only the first suggestion, since a printed name says all it has to say.
   */
  onlyFit?: string;
  /** The only product whose words are all close to the ones said, slips and all ("stel ruler"): enough for a typed list whose draft asks to check it. */
  closest?: string;
};
/** A choice list on WhatsApp has ten rows; two are kept for "add it" and "leave it out". */
const MAX_SUGGESTIONS = 8;
/** How many products are compared letter by letter with one name. */
const CLOSE_LOOK = 200;

/**
 * Lower case, "&" as "and", letters and digits only, single spaces. Letters of any script count (Tamil and Hindi names
 * on handwritten notes, with their vowel signs), so a name written in Tamil can be learned and matched like an English one.
 */
export function normalizeName(raw: string | null | undefined): string {
  return String(raw ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** The key a bill name is remembered under. */
export function aliasKey(raw: string | null | undefined): string {
  return normalizeName(raw).replace(/ /g, '').slice(0, 200);
}

function bigrams(s: string): Map<string, number> {
  const grams = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  return grams;
}

/** Sørensen–Dice similarity of two strings' letter pairs (spaces ignored). */
export function dice(a: string, b: string): number {
  const x = a.replace(/ /g, '');
  const y = b.replace(/ /g, '');
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const gx = bigrams(x);
  const gy = bigrams(y);
  let overlap = 0;
  for (const [g, n] of gx) overlap += Math.min(n, gy.get(g) ?? 0);
  return (2 * overlap) / (x.length - 1 + (y.length - 1));
}

const numbersIn = (s: string) => new Set(s.match(/\d+(?:\.\d+)?/g) ?? []);

/**
 * How alike two names are. Pack sizes matter: "Brake oil 250 ml" is not "Brake oil 100 ml", so names whose numbers
 * differ score much lower even when the words agree.
 */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const tx = new Set(x.split(' '));
  const ty = new Set(y.split(' '));
  let shared = 0;
  for (const t of tx) if (ty.has(t)) shared++;
  const tokens = shared / Math.max(tx.size, ty.size);
  let score = Math.max(dice(x, y), tokens * 0.95);
  const nx = numbersIn(x);
  const ny = numbersIn(y);
  if (nx.size && ny.size) {
    const same = [...nx].every((n) => ny.has(n)) && [...ny].every((n) => nx.has(n));
    if (!same) score *= 0.6;
  }
  return Math.min(1, score);
}

/** Units the same thing is written in; also said in Tamil. */
const UNIT_WORDS: Record<string, string> = {
  gm: 'g', gms: 'g', gram: 'g', grams: 'g', grm: 'g', 'கிராம்': 'g',
  kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', 'கிலோ': 'kg',
  ltr: 'l', ltrs: 'l', lt: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l', 'லிட்டர்': 'l',
  mls: 'ml', watt: 'w', watts: 'w', page: 'pages', pages: 'pages', inch: 'in', inches: 'in',
};
const UNITS = new Set(['g', 'kg', 'mg', 'l', 'ml', 'w', 'pages', 'in', 'cm', 'mm', 'mtr', 'pcs', 'nos', 'pkt', 'box']);
/** Words that say nothing about which product is meant. */
const FILLER = new Set(['and', 'the', 'of', 'sku', 'code', 'product', 'item', 'பொருள்']);

/**
 * The words of a name in one spelling: "Brake-Oil 250ML" and "brake oils 250 ml" are both [brake, oil, 250, ml]. Figures
 * stand apart from their unit, a plural is its singular, and "&" says nothing.
 */
export function nameWords(raw: string | null | undefined): string[] {
  return normalizeName(raw)
    .replace(/(\d)(?=\p{L})/gu, '$1 ')
    .replace(/(\p{L}\p{M}*)(?=\d)/gu, '$1 ')
    .split(' ')
    .filter((w) => w && !FILLER.has(w))
    .map((w) => UNIT_WORDS[w] ?? (/^[a-z]{3,}s$/.test(w) && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w));
}

const compact = (raw: string) => raw.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
const isFigure = (word: string) => /^\d/.test(word);

type Entry = { product: ProductCandidate; code: string; words: string[]; key: string };
type Index = { entries: Entry[]; byCode: Map<string, Entry[]>; byBarcode: Map<string, Entry>; byKey: Map<string, Entry[]>; byWord: Map<string, Entry[]>; /** By the sound of the whole name, for a message in other letters. */ bySound: Map<string, Entry[]>; wordsBySound: Map<string, string[]>; alike: Map<string, Array<[string, number]>> };
const push = (map: Map<string, Entry[]>, key: string, entry: Entry) => {
  const list = map.get(key);
  if (list) list.push(entry);
  else map.set(key, [entry]);
};

/** Built once for a list of products, however many lines are matched against it. */
const INDEXES = new WeakMap<readonly ProductCandidate[], Index>();
function indexOf(products: readonly ProductCandidate[]): Index {
  const known = INDEXES.get(products);
  if (known) return known;
  const index: Index = { entries: [], byCode: new Map(), byBarcode: new Map(), byKey: new Map(), byWord: new Map(), bySound: new Map(), wordsBySound: new Map(), alike: new Map() };
  for (const product of products) {
    const words = nameWords(product.description);
    const entry: Entry = { product, code: compact(product.productCode), words, key: words.join('') };
    index.entries.push(entry);
    if (entry.code) push(index.byCode, entry.code, entry);
    if (entry.key) push(index.byKey, entry.key, entry);
    for (const barcode of product.barcodes ?? []) index.byBarcode.set(compact(barcode), entry);
    for (const word of new Set(words)) push(index.byWord, word, entry);
    const sounds = words.map(soundKey);
    if (sounds.length && sounds.every(Boolean)) push(index.bySound, sounds.join(' '), entry);
  }
  for (const word of index.byWord.keys()) {
    const key = soundKey(word);
    if (key.length >= 2) index.wordsBySound.set(key, [...(index.wordsBySound.get(key) ?? []), word]);
  }
  INDEXES.set(products, index);
  return index;
}

/** No name, code or line of an order is longer: the rest of a longer text is not looked at. */
const MAX_LINE = 2000;
const MAX_WORD = 60;

/** The products whose code stands somewhere in the text ("SPC-009 kadugu", "SKU: SPC 009", "Mustard (SPC009)"). */
function codesIn(text: string, index: Index): Entry[] {
  const parts = (text.slice(0, MAX_LINE).toLowerCase().match(/[a-z0-9]+/g) ?? []).slice(0, 400);
  const found = new Map<string, Entry>();
  for (const from of parts.keys()) {
    let joined = '';
    for (const part of parts.slice(from, from + 5)) {
      joined += part;
      // A code inside other words has letters and figures: a bare "250" or "blue" is part of a name.
      if (joined.length < 3 || !/[a-z]/.test(joined) || !/\d/.test(joined)) continue;
      for (const entry of index.byCode.get(joined) ?? []) found.set(entry.product.id, entry);
    }
  }
  return [...found.values()];
}

/** How alike two words are, 0 to 1: one slip in "colget", or a Tamil word spelt another way, still counts. */
function wordSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (isFigure(a) || isFigure(b)) return 0;
  // Written in other letters: alike by sound or not at all.
  if (isIndic(a) !== isIndic(b)) return soundsAlike(a, b) ? 0.8 : 0;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 3 && long.startsWith(short)) return a.length <= b.length && short.length >= 4 ? 0.9 : 0.6;
  // Too different in length to come near the least that counts.
  if (short.length < 3 || short.length < long.length * 0.42) return 0;
  const edits = editDistance(a, b);
  const byEdits = 1 - edits / long.length;
  return Math.max(byEdits, dice(a, b)) >= 0.6 ? Math.max(byEdits, dice(a, b)) : 0;
}

function editDistance(a: string, b: string): number {
  const [from, to] = [[...a.slice(0, MAX_WORD)], [...b.slice(0, MAX_WORD)]];
  let row = [0, ...to.map((_, i) => i + 1)];
  from.forEach((letter, i) => {
    const next = [i + 1];
    to.forEach((other, j) => next.push(Math.min(next[j]! + 1, row[j + 1]! + 1, row[j]! + (letter === other ? 0 : 1))));
    row = next;
  });
  return row.at(-1)!;
}

/** Whether the figures in two names can be the same product's: "atta 5 kg" is not "atta 10 kg"; no figure said is no clash. */
function figuresClash(said: string[], name: string[]): boolean {
  const wanted = said.filter(isFigure);
  const has = name.filter(isFigure);
  return wanted.length > 0 && has.length > 0 && wanted.some((f) => !has.includes(f));
}

/** The words of the catalogue that a said word may be, with how alike they are. Looked up once for each word. */
function alikeWords(word: string, index: Index): Array<[string, number]> {
  const known = index.alike.get(word);
  if (known) return known;
  const found: Array<[string, number]> = [];
  for (const other of index.byWord.keys()) {
    const s = wordSimilarity(word, other);
    if (s > 0) found.push([other, s]);
  }
  index.alike.set(word, found);
  return found;
}

/**
 * For each product that shares a word with what was said: how much of what was said its name has. A rare word says more than
 * one that many products share. Only these products are looked at closely, so a large catalogue stays quick.
 */
function wordScores(said: string[], index: Index): { scores: Map<Entry, number>; alike: Entry[] } {
  const rarity = (df: number) => Math.log(1 + index.entries.length / df) + 0.1;
  const words = said.filter((w) => !isFigure(w) && !UNITS.has(w));
  const perWord = words.map((word) => {
    const best = new Map<Entry, { s: number; w: number }>();
    for (const [other, s] of alikeWords(word, index)) {
      const holders = index.byWord.get(other)!;
      for (const entry of holders) if (s > (best.get(entry)?.s ?? 0)) best.set(entry, { s, w: rarity(holders.length) });
    }
    return { best, missing: rarity(index.byWord.get(word)?.length ?? 1) * 0.7 };
  });
  const scores = new Map<Entry, number>();
  const alike: Entry[] = [];
  for (const entry of new Set(perWord.flatMap((p) => [...p.best.keys()]))) {
    let got = 0;
    let all = 0;
    for (const { best, missing } of perWord) {
      const hit = best.get(entry);
      got += hit ? hit.w * hit.s : 0;
      all += hit ? hit.w : missing;
    }
    const clash = figuresClash(said, entry.words);
    if (!clash && words.length > 0 && perWord.every((p) => p.best.has(entry))) alike.push(entry);
    scores.set(entry, clash ? (got / all) * 0.7 : got / all);
  }
  return { scores, alike };
}

const labelOf = (p: ProductCandidate) => `${p.description} (${p.productCode})`;

/**
 * Finds the product a line names: by code (also one standing inside the text) or barcode, then a name learned before,
 * then the closest name. One is taken only when it is surely meant; anything less is left for a person, with the best few.
 */
export function matchProduct(
  line: { name: string; code?: string | null },
  products: readonly ProductCandidate[],
  aliases: readonly AliasRow[],
  supplierKey = '',
): ProductMatch {
  const index = indexOf(products);
  const sure = (entry: Entry, score: number, method: MatchMethod): ProductMatch => ({ productId: entry.product.id, score, method, suggestions: [] });
  const choose = (entries: Entry[], score: number): ProductMatch => ({
    productId: null,
    score,
    method: 'none',
    suggestions: entries.slice(0, MAX_SUGGESTIONS).map((e) => ({ productId: e.product.id, score, label: labelOf(e.product) })),
  });

  for (const text of [line.code, line.name]) {
    const whole = compact(text ?? '');
    if (!whole) continue;
    const byCode = index.byCode.get(whole);
    if (byCode?.length === 1) return sure(byCode[0]!, 1, 'code');
    const byBarcode = index.byBarcode.get(whole);
    if (byBarcode) return sure(byBarcode, 1, 'barcode');
    const inside = codesIn(text!, index);
    if (inside.length === 1) return sure(inside[0]!, 1, 'code');
    if (inside.length > 1) return choose(inside, 0.89);
  }

  const key = aliasKey(line.name);
  const learned = aliases.find((a) => a.aliasKey === key && a.supplierKey === supplierKey) ?? aliases.find((a) => a.aliasKey === key && a.supplierKey === '');
  const learnedEntry = learned && index.entries.find((e) => e.product.id === learned.productId);
  if (learnedEntry) return sure(learnedEntry, 0.98, 'alias');

  const said = nameWords(line.name);
  if (!said.length) return choose([], 0);
  const same = index.byKey.get(said.join('')) ?? [];
  if (same.length === 1) return sure(same[0]!, 1, 'name');
  // The same name twice (two codes): a person says which.
  if (same.length > 1) return choose(same, 0.89);

  // Products that have every word said, whatever the order: "pen blue", "atta 5kg" for "Aashirvaad Atta 5 kg".
  const has = (entry: Entry, word: string) => entry.words.some((w) => w === word || (word.length >= 4 && !isFigure(word) && w.startsWith(word)));
  const { scores, alike } = wordScores(said, index);
  const fits = [...scores.keys()].filter((e) => said.every((w) => has(e, w)));
  const fitting = new Set(fits);
  const reordered = fits.filter((e) => e.words.length === said.length && [...e.words].sort().join(' ') === [...said].sort().join(' '));
  if (reordered.length === 1) return sure(reordered[0]!, 0.97, 'name');

  // Letter-by-letter likeness is slow: only for the best by their words, which hold every product worth offering.
  const nearest = scores.size <= CLOSE_LOOK ? [...scores] : [...scores].sort((a, b) => b[1] - a[1]).slice(0, CLOSE_LOOK);
  const scored = nearest
    .map(([entry, words]) => ({ entry, likeness: nameSimilarity(line.name, entry.product.description), words, fits: fitting.has(entry) }))
    .map((s) => ({ ...s, score: s.fits ? Math.max(0.89, s.likeness) : Math.max(s.likeness, Math.min(s.words, 0.89)) }))
    .filter((s) => s.score >= SUGGEST_MATCH)
    .sort((a, b) => b.score - a.score || b.likeness - a.likeness);
  const suggestions = scored.slice(0, MAX_SUGGESTIONS).map((s) => ({ productId: s.entry.product.id, score: round(s.score), label: labelOf(s.entry.product) }));
  const best = scored[0];
  const onlyFit = { ...(fits.length === 1 ? { onlyFit: fits[0]!.product.id } : {}), ...(alike.length === 1 ? { closest: alike[0]!.product.id } : {}) };
  // A near tie between two products is not a match, nor is another size of the same thing: a person picks.
  const tie = scored[1] && best && best.likeness - scored[1].likeness < 0.03;
  if (best && best.likeness >= AUTO_MATCH && !tie && !figuresClash(said, best.entry.words)) return { productId: best.entry.product.id, score: round(best.likeness), method: 'name', suggestions };
  return { productId: null, score: best ? round(Math.min(best.score, 0.89)) : 0, method: 'none', suggestions, ...onlyFit };
}

/**
 * The products a whole message names: by a code or barcode standing in it, or by their full name ("price of kadugu please").
 * Only what is certain, so it can be told to the model as a fact.
 */
export function productsNamed(text: string, products: readonly ProductCandidate[]): ProductCandidate[] {
  const index = indexOf(products);
  const found = new Map<string, ProductCandidate>();
  const take = (entries: Entry[] | undefined) => (entries ?? []).forEach((e) => found.set(e.product.id, e.product));
  for (const line of text.split('\n').slice(0, 200)) {
    take(codesIn(line, index));
    for (const digits of line.match(/\d{8,14}/g) ?? []) take([index.byBarcode.get(digits)].filter((e): e is Entry => Boolean(e)));
    const words = nameWords(line.slice(0, MAX_LINE)).slice(0, 60);
    for (const from of words.keys()) {
      let key = '';
      for (const word of words.slice(from, from + 6)) {
        key += word;
        if (key.length >= 3) take(index.byKey.get(key));
      }
    }
    if (found.size >= 80) break;
  }
  return [...found.values()];
}

/**
 * Products whose full name a message has in other letters: "ब्लू पेन" for Blue Pen, "kadugu" for கடுகு. A likeness, not a certainty
 * (vowels are not compared), so whoever uses it shows the words beside the product.
 */
export function productsSounded(text: string, products: readonly ProductCandidate[]): Array<{ said: string; product: ProductCandidate }> {
  const index = indexOf(products);
  const found = new Map<string, { said: string; product: ProductCandidate }>();
  for (const line of text.split('\n').slice(0, 200)) {
    const words = nameWords(line.slice(0, MAX_LINE)).slice(0, 60);
    for (const from of words.keys()) {
      const span: string[] = [];
      for (const word of words.slice(from, from + 6)) {
        if (!soundKey(word)) break;
        span.push(word);
        const sounds = span.map(soundKey);
        // Three sounds at least: with fewer, too many words are alike.
        if (sounds.join('').length < 3 || span.every((w) => ASKING.has(w) || isCommonWord(w, 'goods'))) continue;
        const alike = (index.bySound.get(sounds.join(' ')) ?? []).filter((e) => e.words.join(' ') !== span.join(' ') && e.words.every((w, i) => w === span[i] || soundsAlike(w, span[i]!)));
        if (alike.length === 1) found.set(alike[0]!.product.id, { said: span.join(' '), product: alike[0]!.product });
      }
    }
  }
  return [...found.values()].slice(0, 20);
}

/** Words of a message that ask for something and name nothing, though a product may have them in its name ("Old Stock Candle"). */
const ASKING = new Set(('stock price rate order orders sale sales bill total main store new old today item items product list code much many need want have from with show tell give send make draft add buy sell').split(' '));

/**
 * The products a message may mean by one word of their name, in any letters: "maggi", "மேகி" for Maggi Noodles 70g. Only a word few
 * products have; those named in full are not repeated.
 */
export function productsHinted(text: string, products: readonly ProductCandidate[]): ProductCandidate[] {
  const index = indexOf(products);
  const named = new Set(productsNamed(text, products).map((p) => p.id));
  const found = new Map<string, ProductCandidate>();
  for (const word of new Set(nameWords(text.slice(0, 2000)).slice(0, 60))) {
    if (isFigure(word) || UNITS.has(word) || ASKING.has(word)) continue;
    const key = soundKey(word);
    const inOtherLetters = key.length >= 2 ? (index.wordsBySound.get(key) ?? []).filter((w) => !ASKING.has(w) && mayName(word, w, 'goods')) : [];
    const entries = [...(word.length >= 3 ? [word] : []), ...inOtherLetters].flatMap((w) => index.byWord.get(w) ?? []);
    if (entries.length <= MAX_SUGGESTIONS) for (const e of entries) if (!named.has(e.product.id)) found.set(e.product.id, e.product);
  }
  return [...found.values()].slice(0, 12);
}

export type PartyCandidate = { id: string; name: string; gstin: string | null; phone: string | null };
export type PartyMatch = { id: string | null; score: number; method: 'gstin' | 'phone' | 'name' | 'sender' | 'none' | 'manual'; suggestions: Array<{ id: string; score: number; label: string }>;
  /** The only party that has every word said, give or take a slip ("Asha", "Aasha Stores"). Enough for a draft the person reads, not for money. */
  onlyFit?: string;
  /** How many parties have every word said. */
  fits?: number;
};

/** Last ten digits: enough to compare Indian numbers written with or without +91 / 0. */
export function phoneKey(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\D/g, '').slice(-10);
}

/** Words half the trade has in its name: they hardly tell two parties apart. */
const TRADE_WORDS = new Set(
  ('agency agencie agencies store stores shop mart trader traders trading enterprise enterprises company co corporation corp pvt private ltd limited llp and sons son bros brothers ' +
    'medical medicals pharmacy distributor distributors supplier suppliers supply supplies marketing industries industry wholesale retail super sri shri shree the m s ms messrs').split(' '),
);
const tradeWeight = (word: string) => (TRADE_WORDS.has(word) ? 0.3 : 1);

/** A party's name without its address or title: "Kumar Agencies - ABC, Main Road, Madurai" and "M/s Kumar Agencies" are Kumar Agencies. */
function partyWords(raw: string): string[] {
  const name = raw.replace(/^\s*(?:m\s*\/\s*s\.?|messrs\.?)\s+/i, '').split(/\s[-–—|]\s|[,\n(]/)[0]!;
  return normalizeName(name).split(' ').filter((w) => w && w !== 'and');
}

/** How much of `words` is in `other`, by weight. */
function covered(words: string[], other: string[]): number {
  let got = 0;
  let all = 0;
  for (const word of words) {
    const w = tradeWeight(word);
    all += w;
    got += w * Math.max(0, ...other.map((o) => (word === o ? 1 : wordSimilarity(word, o))));
  }
  return all ? got / all : 0;
}

/** Finds a customer or supplier: by GSTIN, then phone, then the closest name. */
export function matchParty(party: { name: string | null; gstin: string | null; phone: string | null }, candidates: readonly PartyCandidate[]): PartyMatch {
  const gstin = party.gstin?.trim().toUpperCase();
  if (gstin) {
    const hit = candidates.find((c) => c.gstin?.trim().toUpperCase() === gstin);
    if (hit) return { id: hit.id, score: 1, method: 'gstin', suggestions: [{ id: hit.id, score: 1, label: hit.name }] };
  }
  // A phone number may be given where the name belongs.
  const phone = phoneKey(party.phone) || (/^[\d\s+()-]{10,}$/.test(party.name ?? '') ? phoneKey(party.name) : '');
  if (phone.length === 10) {
    const hits = candidates.filter((c) => phoneKey(c.phone) === phone);
    if (hits.length === 1) return { id: hits[0].id, score: 0.97, method: 'phone', suggestions: [{ id: hits[0].id, score: 0.97, label: hits[0].name }] };
  }
  const said = partyWords(party.name ?? '');
  if (!said.length) return { id: null, score: 0, method: 'none', suggestions: [] };
  const key = said.join('');
  // "store" or "traders" alone names nobody, even where only one party has the word.
  const names = said.some((w) => !TRADE_WORDS.has(w));
  const scored = candidates
    .map((c) => {
      const words = partyWords(c.name);
      const forward = covered(said, words);
      // The same name in both directions is a match; a name that only holds the other is a suggestion.
      const score = words.join('') === key ? 1 : Math.min(forward, (forward + covered(words, said)) / 2);
      return { c, score, fits: names && (said.every((w) => words.some((o) => o === w || wordSimilarity(w, o) >= 0.75 || (TRADE_WORDS.has(o) && wordSimilarity(w, o) > 0))) || words.every((o) => said.includes(o))) };
    })
    .sort((a, b) => b.score - a.score);
  const near = scored.filter((s) => s.score >= SUGGEST_MATCH || s.fits);
  const suggestions = near.slice(0, MAX_SUGGESTIONS).map((s) => ({ id: s.c.id, score: round(s.score), label: s.c.name }));
  const best = scored[0];
  const fits = scored.filter((s) => s.fits);
  const tie = (scored[1] && best && best.score - scored[1].score < 0.03) || (best && best.score < 1 && fits.length > 1);
  if (best && best.score >= AUTO_MATCH && !tie) return { id: best.c.id, score: round(best.score), method: 'name', suggestions };
  return { id: null, score: best ? round(Math.min(best.score, 0.89)) : 0, method: 'none', suggestions, fits: fits.length, ...(fits.length === 1 ? { onlyFit: fits[0]!.c.id } : {}) };
}

/** Whether a party's name stands in the message only in other letters, so it was found by its sound. */
export function namedBySound(text: string, name: string): boolean {
  const said = new Set(normalizeName(text.slice(0, 4000)).split(' '));
  return partyWords(name).some((w) => !TRADE_WORDS.has(w) && !said.has(w));
}

/** The parties a whole message names: every word of the name that tells it apart stands in the message, in any letters. A word that only asks or counts names nobody by its sound. */
export function partiesNamed(text: string, candidates: readonly PartyCandidate[]): PartyCandidate[] {
  const said = new Set(normalizeName(text.slice(0, 4000)).split(' '));
  const sounds = [...said].map((w) => ({ w, indic: isIndic(w), key: soundKey(w) })).filter((s) => s.key.length >= 2 && !isCommonWord(s.w));
  const inOtherLetters = (word: string) => sounds.some((s) => s.indic !== isIndic(word) && mayName(s.w, word));
  const named = candidates.filter((c) => {
    const words = partyWords(c.name);
    const own = words.filter((w) => !TRADE_WORDS.has(w));
    return own.length > 0 && own.join('').length >= 3 && own.every((w) => said.has(w) || inOtherLetters(w));
  });
  // "Sri Balaji Traders" in full is not Sri Balaji Trading Co as well.
  const own = (c: PartyCandidate) => partyWords(c.name).filter((w) => !TRADE_WORDS.has(w)).join(' ');
  const inFull = new Set(named.filter((c) => partyWords(c.name).every((w) => said.has(w) || inOtherLetters(w))));
  return named.filter((c) => inFull.has(c) || ![...inFull].some((f) => own(f) === own(c)));
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;
