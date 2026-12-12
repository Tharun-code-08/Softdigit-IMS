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
};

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

/** Finds the product a bill line names: by code or barcode, then a name learned before, then the closest name. */
export function matchProduct(
  line: { name: string; code?: string | null },
  products: readonly ProductCandidate[],
  aliases: readonly AliasRow[],
  supplierKey = '',
): ProductMatch {
  const code = line.code?.trim().toLowerCase();
  if (code) {
    const byCode = products.find((p) => p.productCode.toLowerCase() === code);
    if (byCode) return { productId: byCode.id, score: 1, method: 'code', suggestions: [] };
    const byBarcode = products.find((p) => p.barcodes?.some((b) => b.toLowerCase() === code));
    if (byBarcode) return { productId: byBarcode.id, score: 1, method: 'barcode', suggestions: [] };
  }
  const key = aliasKey(line.name);
  const learned = aliases.find((a) => a.aliasKey === key && a.supplierKey === supplierKey) ?? aliases.find((a) => a.aliasKey === key && a.supplierKey === '');
  if (learned && products.some((p) => p.id === learned.productId)) {
    return { productId: learned.productId, score: 0.98, method: 'alias', suggestions: [] };
  }
  const scored = products
    .map((p) => ({ product: p, score: Math.max(nameSimilarity(line.name, p.description), nameSimilarity(line.name, p.productCode) * 0.9) }))
    .sort((a, b) => b.score - a.score);
  const suggestions = scored
    .filter((s) => s.score >= SUGGEST_MATCH)
    .slice(0, 3)
    .map((s) => ({ productId: s.product.id, score: round(s.score), label: `${s.product.description} (${s.product.productCode})` }));
  const best = scored[0];
  // A near tie between two products is not a match: a person picks.
  const tie = scored[1] && best && best.score - scored[1].score < 0.03;
  if (best && best.score >= AUTO_MATCH && !tie) return { productId: best.product.id, score: round(best.score), method: 'name', suggestions };
  return { productId: null, score: best ? round(best.score) : 0, method: 'none', suggestions };
}

export type PartyCandidate = { id: string; name: string; gstin: string | null; phone: string | null };
export type PartyMatch = { id: string | null; score: number; method: 'gstin' | 'phone' | 'name' | 'sender' | 'none' | 'manual'; suggestions: Array<{ id: string; score: number; label: string }> };

/** Last ten digits: enough to compare Indian numbers written with or without +91 / 0. */
export function phoneKey(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\D/g, '').slice(-10);
}

/** Finds a customer or supplier: by GSTIN, then phone, then the closest name. */
export function matchParty(party: { name: string | null; gstin: string | null; phone: string | null }, candidates: readonly PartyCandidate[]): PartyMatch {
  const gstin = party.gstin?.trim().toUpperCase();
  if (gstin) {
    const hit = candidates.find((c) => c.gstin?.trim().toUpperCase() === gstin);
    if (hit) return { id: hit.id, score: 1, method: 'gstin', suggestions: [{ id: hit.id, score: 1, label: hit.name }] };
  }
  const phone = phoneKey(party.phone);
  if (phone.length === 10) {
    const hits = candidates.filter((c) => phoneKey(c.phone) === phone);
    if (hits.length === 1) return { id: hits[0].id, score: 0.97, method: 'phone', suggestions: [{ id: hits[0].id, score: 0.97, label: hits[0].name }] };
  }
  if (!party.name) return { id: null, score: 0, method: 'none', suggestions: [] };
  const scored = candidates.map((c) => ({ c, score: nameSimilarity(party.name!, c.name) })).sort((a, b) => b.score - a.score);
  const suggestions = scored
    .filter((s) => s.score >= SUGGEST_MATCH)
    .slice(0, 3)
    .map((s) => ({ id: s.c.id, score: round(s.score), label: s.c.name }));
  const best = scored[0];
  const tie = scored[1] && best && best.score - scored[1].score < 0.03;
  if (best && best.score >= AUTO_MATCH && !tie) return { id: best.c.id, score: round(best.score), method: 'name', suggestions };
  return { id: null, score: best ? round(best.score) : 0, method: 'none', suggestions };
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;
