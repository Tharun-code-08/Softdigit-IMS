import type { ImportDomain } from '@prisma/client';
import { IMPORT_DOMAINS, type ImportField } from './import-domains';

/** System field key -> column index in the sheet, or null when the field is not mapped. */
export type ColumnMapping = Record<string, number | null>;

export type MappingSuggestion = {
  field: string;
  column: number | null;
  header: string | null;
  confidence: 'exact' | 'alias' | 'similar' | 'none';
};

export type MappingProblem = { field?: string; column?: number; code: string; message: string };

/** Lower case, accents and punctuation removed, words single-spaced. */
export function normalizeHeader(header: string): string {
  return header
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[%]/g, ' % ')
    .replace(/[_\-./()#:]+/g, ' ')
    .replace(/[^a-z0-9% ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(value: string): Set<string> {
  return new Set(normalizeHeader(value).split(' ').filter((t) => t.length > 1 || t === '%'));
}

/** Overlap of words between two headers, 0..1. */
function similarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return (2 * shared) / (ta.size + tb.size);
}

function scoreField(field: ImportField, header: string): { score: number; confidence: MappingSuggestion['confidence'] } {
  const h = normalizeHeader(header);
  if (!h) return { score: 0, confidence: 'none' };
  if (h === normalizeHeader(field.label) || h === normalizeHeader(field.key)) return { score: 1, confidence: 'exact' };
  if (field.aliases.some((alias) => normalizeHeader(alias) === h)) return { score: 0.95, confidence: 'alias' };
  const best = Math.max(similarity(field.label, header), ...field.aliases.map((alias) => similarity(alias, header)));
  return best >= 0.67 ? { score: best * 0.8, confidence: 'similar' } : { score: 0, confidence: 'none' };
}

/**
 * Suggests a column for each field. Each column is used at most once; when two
 * fields want the same column, the better match wins and the other looks again.
 * `profile` (a saved mapping by header text) takes precedence when its header exists.
 */
export function suggestMapping(domain: ImportDomain, headers: string[], profile?: Record<string, string | null>): MappingSuggestion[] {
  const fields = IMPORT_DOMAINS[domain].fields;
  const candidates: { field: string; column: number; score: number; confidence: MappingSuggestion['confidence'] }[] = [];
  const byHeader = new Map(headers.map((h, i) => [normalizeHeader(h), i] as const));
  for (const field of fields) {
    const saved = profile?.[field.key];
    if (saved) {
      const column = byHeader.get(normalizeHeader(saved));
      if (column !== undefined) {
        candidates.push({ field: field.key, column, score: 2, confidence: 'exact' });
        continue;
      }
    }
    headers.forEach((header, column) => {
      const { score, confidence } = scoreField(field, header);
      if (score > 0) candidates.push({ field: field.key, column, score, confidence });
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  const usedColumns = new Set<number>();
  const chosen = new Map<string, (typeof candidates)[number]>();
  for (const c of candidates) {
    if (chosen.has(c.field) || usedColumns.has(c.column)) continue;
    chosen.set(c.field, c);
    usedColumns.add(c.column);
  }
  return fields.map((field) => {
    const c = chosen.get(field.key);
    return c
      ? { field: field.key, column: c.column, header: headers[c.column] ?? null, confidence: c.confidence }
      : { field: field.key, column: null, header: null, confidence: 'none' as const };
  });
}

export function mappingFromSuggestions(suggestions: MappingSuggestion[]): ColumnMapping {
  return Object.fromEntries(suggestions.map((s) => [s.field, s.column]));
}

const NUMERIC_TYPES = new Set(['decimal', 'quantity']);

/**
 * Checks a mapping before validation runs: every key is a field of the domain,
 * every column exists, no column feeds two fields, required fields are mapped,
 * and a numeric or date field is not fed by a column whose sample values are
 * clearly text (an incompatible mapping).
 */
export function validateMapping(domain: ImportDomain, mapping: ColumnMapping, headers: string[], sampleRows: string[][]): MappingProblem[] {
  const problems: MappingProblem[] = [];
  const fields = IMPORT_DOMAINS[domain].fields;
  const known = new Set(fields.map((f) => f.key));
  for (const key of Object.keys(mapping)) {
    if (!known.has(key)) problems.push({ field: key, code: 'UNKNOWN_FIELD', message: `"${key}" is not a field of this import` });
  }
  const seen = new Map<number, string>();
  for (const field of fields) {
    const column = mapping[field.key];
    if (column === undefined || column === null) {
      if (field.required) problems.push({ field: field.key, code: 'REQUIRED_FIELD_UNMAPPED', message: `${field.label} is required: choose the column that holds it` });
      continue;
    }
    if (!Number.isInteger(column) || column < 0 || column >= headers.length) {
      problems.push({ field: field.key, column, code: 'UNKNOWN_COLUMN', message: `${field.label} points at a column that is not in the sheet` });
      continue;
    }
    const other = seen.get(column);
    if (other) {
      problems.push({ field: field.key, column, code: 'COLUMN_MAPPED_TWICE', message: `Column "${headers[column]}" is already mapped to ${other}` });
      continue;
    }
    seen.set(column, field.label);
    if (NUMERIC_TYPES.has(field.type) || field.type === 'date') {
      const values = sampleRows.map((r) => (r[column] ?? '').trim()).filter(Boolean).slice(0, 20);
      const looksNumeric = (v: string) => !Number.isNaN(Number(v.replace(/[,\s₹$€£]/g, '').replace(/^\((.*)\)$/, '-$1')));
      const looksDate = (v: string) => looksNumeric(v) || /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test(v) || !Number.isNaN(Date.parse(v));
      const check = field.type === 'date' ? looksDate : looksNumeric;
      if (values.length >= 3 && values.filter((v) => !check(v)).length / values.length > 0.8) {
        problems.push({
          field: field.key,
          column,
          code: 'INCOMPATIBLE_MAPPING',
          message: `Column "${headers[column]}" holds text, but ${field.label} needs ${field.type === 'date' ? 'dates' : 'numbers'}`,
        });
      }
    }
  }
  return problems;
}

/** Saved profiles store header text, so they work on files with columns in another order. */
export function mappingToProfile(mapping: ColumnMapping, headers: string[]): Record<string, string | null> {
  return Object.fromEntries(Object.entries(mapping).map(([field, column]) => [field, column === null || column === undefined ? null : headers[column] ?? null]));
}
