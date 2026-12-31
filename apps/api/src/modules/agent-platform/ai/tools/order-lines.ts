import type { TypedLine } from '../../reading/typed-reading.service';
import { ProductFinder, isNotFound, type FoundProduct, type NotFound } from './product-finder.service';
import { saidNumber, saidUnit } from './said-values';
import { ToolRefusal } from './tool-refusal';

/** A line of a document as a tool was given it. */
export type SaidLine = Record<string, unknown>;
export type ReadLine = { raw: SaidLine; said: string; quantity: number; unit: string | null; found: FoundProduct | NotFound };

/** Reads every line before anything is decided, so all that is unclear is asked about at once, never one line at a time. */
export function readLines(finder: ProductFinder, raws: SaidLine[]): ReadLine[] {
  const lines = raws.map((raw) => ({ raw: raw ?? {}, said: ProductFinder.said(raw ?? {}), quantity: saidNumber(raw?.quantity), unit: saidUnit(raw?.quantity, raw?.unit ?? raw?.uom), found: finder.find(raw ?? {}) }));
  const without = lines.filter((l) => l.quantity === null || l.quantity <= 0);
  if (without.length) {
    const names = without.map((l) => (isNotFound(l.found) ? l.said : l.found.description)).join(', ');
    throw new ToolRefusal(`Each item needs a quantity above zero. Ask how many of: ${names}. Never fill in a quantity yourself.`);
  }
  return lines as ReadLine[];
}

export const allFound = (lines: ReadLine[]): lines is Array<ReadLine & { found: FoundProduct }> => lines.every((l) => !isNotFound(l.found));

/** A known product that cannot be used here (kept in another store, switched off): the person decides that first. */
export function notUsable(lines: ReadLine[]): NotFound | null {
  const stuck = lines.filter((l): l is ReadLine & { found: NotFound } => isNotFound(l.found) && Boolean(l.found.known));
  return stuck.length ? { clarify: stuck.map((l) => l.found.clarify).join(' '), candidates: stuck.flatMap((l) => l.found.candidates ?? []) } : null;
}

/** What to ask about every open line, in one answer. */
export function askAll(lines: ReadLine[]): NotFound {
  const open = lines.filter((l): l is ReadLine & { found: NotFound } => isNotFound(l.found));
  return { clarify: open.map((l) => l.found.clarify).join(' '), candidates: open.flatMap((l) => l.found.candidates ?? []) };
}

/** The lines for a list draft: a known product by its code, an open one by the words that were said. */
export const toTyped = (lines: ReadLine[], price: string): TypedLine[] =>
  lines.map((l) => ({
    name: isNotFound(l.found) ? l.said : l.found.description,
    code: isNotFound(l.found) ? null : l.found.productCode || null,
    quantity: l.quantity,
    unit: l.unit,
    rate: saidNumber(l.raw[price]),
  }));
