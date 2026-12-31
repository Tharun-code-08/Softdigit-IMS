import { matchParty, matchProduct, type AliasRow, type PartyCandidate, type ProductCandidate } from '../../../common/matching/name-matching';
import type { LineIssue, MatchedLine, MatchedParty, MatchedReading, ReadingKind } from './reading.types';
import type { ParsedReading } from './reading.schema';

export type MatchCandidates = {
  products: readonly ProductCandidate[];
  aliases: readonly AliasRow[];
  suppliers: readonly PartyCandidate[];
  customers: readonly PartyCandidate[];
};

/** Papers whose lines are counted or ordered, so a line without a quantity is a problem. */
const QUANTITY_KINDS: ReadonlySet<ReadingKind> = new Set(['PURCHASE_ORDER', 'SUPPLIER_BILL', 'SALES_ORDER', 'QUOTATION_REQUEST', 'STOCK_COUNT', 'OPENING_STOCK', 'RETURN_NOTE', 'DELIVERY_NOTE', 'GOODS_ISSUE', 'STOCK_RETURN']);
/** Papers whose lines must be products the workspace already has (or will be asked to create). */
const KNOWN_PRODUCT_KINDS: ReadonlySet<ReadingKind> = new Set(['PURCHASE_ORDER', 'SUPPLIER_BILL', 'SALES_ORDER', 'QUOTATION_REQUEST', 'PRICE_LIST', 'STOCK_COUNT', 'RETURN_NOTE', 'DELIVERY_NOTE', 'GOODS_ISSUE', 'STOCK_RETURN']);

/** quantity × rate against the line total, when the paper gives all three: a rupee, or 1%, of give. */
export function amountIssue(quantity: number | null, rate: number | null, amount: number | null): LineIssue | null {
  if (quantity === null || rate === null || amount === null) return null;
  const expected = Math.round(quantity * rate * 100) / 100;
  const allowed = Math.max(1, amount * 0.01);
  return Math.abs(expected - amount) > allowed ? { code: 'amount_mismatch', expected, written: amount } : null;
}

function toParty(match: ReturnType<typeof matchParty>, candidates: readonly PartyCandidate[]): MatchedParty {
  const label = (id: string | null) => candidates.find((c) => c.id === id)?.name ?? null;
  return { id: match.id, label: label(match.id), score: match.score, suggestions: match.suggestions.map((s) => ({ id: s.id, label: s.label, score: s.score })) };
}

/**
 * Matches a reading to the workspace's records and checks the numbers it can check. Pure: the service loads the
 * candidates. A line is matched by code, then a name the shop used before (per supplier), then by closest name; a near
 * tie or a low score is left unmatched with suggestions, never guessed.
 */
export function matchReading(parsed: ParsedReading, candidates: MatchCandidates, options: { typed?: boolean } = {}): MatchedReading {
  const { reading, truncated } = parsed;
  const role = reading.party?.role ?? 'unknown';
  const partyInput = reading.party ? { name: reading.party.name, gstin: reading.party.gstin, phone: reading.party.phone } : null;
  const hasParty = Boolean(partyInput && (partyInput.name || partyInput.gstin || partyInput.phone));
  const party = (rows: readonly PartyCandidate[]) => {
    const match = matchParty(partyInput!, rows);
    return toParty(options.typed && !match.id && match.onlyFit ? { ...match, id: match.onlyFit } : match, rows);
  };
  const supplier = hasParty && role !== 'customer' ? party(candidates.suppliers) : null;
  const customer = hasParty && role !== 'supplier' ? party(candidates.customers) : null;
  const supplierKey = supplier?.id ?? '';

  const byId = new Map(candidates.products.map((p) => [p.id, p]));
  const lines: MatchedLine[] = reading.lines.map((line, i) => {
    const found = matchProduct({ name: line.english || line.written, code: line.code }, candidates.products, candidates.aliases, supplierKey);
    // The name as written (a Tamil or Hindi name) may be a name the shop used before.
    const learned = !found.productId && line.written !== line.english ? matchProduct({ name: line.written, code: line.code }, candidates.products, candidates.aliases, supplierKey) : found;
    const closest = learned.productId ? learned : found;
    // Typed: the only product that fits is meant; one that fits but for a slip is used too, and shown to be checked ('ai').
    const typedFor = options.typed && !closest.productId ? (closest.onlyFit ?? closest.closest) : undefined;
    const best = typedFor ? { ...closest, productId: typedFor, method: closest.onlyFit ? ('name' as const) : ('ai' as const) } : closest;
    const product = best.productId ? byId.get(best.productId) : undefined;
    const issues: LineIssue[] = [];
    if (line.unclear.length) issues.push({ code: 'unclear', fields: line.unclear });
    const arithmetic = amountIssue(line.quantity, line.rate, line.amount);
    if (arithmetic) issues.push(arithmetic);
    if (!line.crossedOut && line.quantity === null && QUANTITY_KINDS.has(reading.kind)) issues.push({ code: 'no_quantity' });
    if (!line.crossedOut && !best.productId && KNOWN_PRODUCT_KINDS.has(reading.kind)) issues.push({ code: 'no_product_match' });
    return {
      ...line,
      index: i + 1,
      match: {
        productId: best.productId,
        label: product ? `${product.description} (${product.productCode})` : null,
        code: product?.productCode ?? null,
        uom: product?.uom ?? null,
        score: best.score,
        method: best.method,
        suggestions: best.suggestions.map((s) => ({ id: s.productId, label: s.label, score: s.score })),
      },
      issues,
    };
  });
  return { ...reading, lines, truncated, supplier, customer };
}
