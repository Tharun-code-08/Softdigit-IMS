import { ImportDomain } from '@prisma/client';
import { suggestMapping } from './column-mapping';
import { detectHeaderRow, type ParsedSheet } from '../../common/spreadsheets/file-inspection';
import { IMPORT_DOMAINS } from './import-domains';

/** How well one sheet's headers fit one import type. */
export type DomainFit = {
  domain: ImportDomain;
  sheetName: string;
  headerRow: number;
  /** Every required field found a column. */
  complete: boolean;
  /** Mapped fields: 1 for an exact or alias match, 0.5 for a similar one. */
  score: number;
  /** Labels of required fields with no column. */
  missing: string[];
};

export type DomainGuess =
  | { kind: 'match'; fit: DomainFit }
  /** Two import types fit about as well (a list of names and phones could be suppliers or customers). */
  | { kind: 'ambiguous'; domains: ImportDomain[] }
  /** Nothing fits; `closest` is the best partial fit, to say which columns are missing. */
  | { kind: 'none'; closest: DomainFit | null };

/** Fits closer than this are a tie. */
const TIE_MARGIN = 0.5;

/** Scores every sheet against every allowed import type. */
export function fitDomains(sheets: ParsedSheet[], domains: readonly ImportDomain[]): DomainFit[] {
  const fits: DomainFit[] = [];
  for (const sheet of sheets) {
    if (sheet.rows.length < 2) continue;
    const headerRow = detectHeaderRow(sheet.rows);
    const headers = (sheet.rows[headerRow - 1] ?? []).map((h) => h.trim());
    if (headers.filter(Boolean).length < 2) continue;
    for (const domain of domains) {
      const fields = IMPORT_DOMAINS[domain].fields;
      const suggestions = suggestMapping(domain, headers);
      let score = 0;
      const missing: string[] = [];
      for (const field of fields) {
        const s = suggestions.find((x) => x.field === field.key);
        if (s && s.column !== null) score += s.confidence === 'similar' ? 0.5 : 1;
        else if (field.required) missing.push(field.label);
      }
      fits.push({ domain, sheetName: sheet.name, headerRow, complete: missing.length === 0, score, missing });
    }
  }
  return fits;
}

/**
 * Which import a file is, from its headers. `hint` (from what the user typed, see `domainHint`) decides between
 * close fits and limits the guess to that type. Only allowed types are considered.
 */
export function guessImportDomain(sheets: ParsedSheet[], allowed: readonly ImportDomain[], hint?: ImportDomain | null): DomainGuess {
  const domains = hint ? allowed.filter((d) => d === hint) : allowed;
  const fits = fitDomains(sheets, domains);
  const byScore = (a: DomainFit, b: DomainFit) => b.score - a.score;
  const complete = fits.filter((f) => f.complete).sort(byScore);
  if (!complete.length) {
    // The closest partial fit: fewest missing columns, then most matched.
    const closest = [...fits].sort((a, b) => a.missing.length - b.missing.length || b.score - a.score)[0] ?? null;
    return { kind: 'none', closest: closest && closest.score > 0 ? closest : null };
  }
  const best = complete[0];
  const rivals = complete.filter((f) => f.domain !== best.domain && best.score - f.score < TIE_MARGIN);
  if (rivals.length) return { kind: 'ambiguous', domains: [best.domain, ...new Set(rivals.map((r) => r.domain))] };
  return { kind: 'match', fit: best };
}

/** Words that name an import type, most specific first ("opening stock of products" is opening stock). */
const HINTS: [ImportDomain, RegExp][] = [
  [ImportDomain.OPENING_BALANCES, /\b(opening balances?|balances?|receivables?|payables?|outstanding)\b/i],
  [ImportDomain.OPENING_STOCK, /\b(opening stock|stock on hand|on hand|stock|quantit(y|ies))\b/i],
  [ImportDomain.SUPPLIERS, /\b(suppliers?|vendors?)\b/i],
  [ImportDomain.CUSTOMERS, /\b(customers?|clients?|buyers?)\b/i],
  [ImportDomain.PRODUCTS, /\b(products?|items?|catalog(ue)?|price ?list|skus?)\b/i],
];

/** The import type the user's own words name, if any. */
export function domainHint(text: string | null | undefined): ImportDomain | null {
  if (!text) return null;
  return HINTS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
