import type { TaskRecord } from '../tasks/task-records';

/** A record an answer names, for the app to open. `number` is what the person reads: the number of a document, the name of a customer, supplier or product. */
export type AnswerRecord = Pick<TaskRecord, 'kind'> & { id: string; number: string };

/** A record a tool looked up. An answer may also name it by its `code`. */
export type LookedUpRecord = AnswerRecord & { code?: string };

/** More links than this under an answer are a list, which has its own page. */
export const MOST_RECORDS = 5;

const plain = (text: string) => text.normalize('NFC').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** A bare "12" stands in many answers that are not about number 12. */
const canBeTold = (name: string) => name.length >= 5 || (name.length >= 3 && /\p{L}/u.test(name));

/** The name as a whole: not INV-0004 in INV-00042, and no word of another word. */
const asWhole = (name: string) => new RegExp(`(?<![\\p{L}\\p{N}\\p{M}]|\\p{N}[-/])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}\\p{M}]|[-/]\\p{N})`, 'gu');

/**
 * The records an answer names, out of those its tools looked up: each once, in the order of the answer, at most MOST_RECORDS. Two
 * records of one name are left out, since which of them is meant cannot be told.
 */
export function recordsIn(answer: string, lookedUp: readonly LookedUpRecord[]): AnswerRecord[] {
  const records = new Map<string, LookedUpRecord>();
  const named = new Map<string, Set<string>>();
  for (const record of lookedUp) {
    const key = `${record.kind}:${record.id}`;
    if (!records.has(key)) records.set(key, record);
    for (const name of [record.number, record.code ?? ''].map(plain).filter(canBeTold)) named.set(name, (named.get(name) ?? new Set<string>()).add(key));
  }

  let text = plain(answer);
  const places = new Map<string, number>();
  // The longest first: what it covers is blanked, so "Blue Pen" is not found in "Blue Pen 0.7".
  for (const [name, keys] of [...named].sort(([one], [other]) => other.length - one.length)) {
    const place = text.search(asWhole(name));
    if (place < 0) continue;
    text = text.replace(asWhole(name), (found) => ' '.repeat(found.length));
    const [key] = keys;
    if (keys.size === 1 && key) places.set(key, Math.min(place, places.get(key) ?? place));
  }
  return [...places]
    .sort(([, one], [, other]) => one - other)
    .slice(0, MOST_RECORDS)
    .map(([key]) => {
      const { kind, id, number } = records.get(key)!;
      return { kind, id, number };
    });
}

/** The records of a saved answer, read back; what is not one is left out. */
export function savedRecords(value: unknown): AnswerRecord[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((one): one is AnswerRecord => Boolean(one) && typeof one === 'object' && [one.kind, one.id, one.number].every((part) => typeof part === 'string' && part !== ''))
    .slice(0, MOST_RECORDS)
    .map(({ kind, id, number }) => ({ kind, id, number }));
}

/** For a tool that returns rows, or one row: which record each is, by the names of its fields. */
export function rowsAre(kind: AnswerRecord['kind'], number: string, code?: string): (value: unknown) => LookedUpRecord[] {
  return (value) =>
    (Array.isArray(value) ? value : [value]).flatMap((row: unknown) => {
      if (!row || typeof row !== 'object') return [];
      const { id, [number]: shown, [code ?? '']: short } = row as Record<string, unknown>;
      return typeof id === 'string' && typeof shown === 'string' ? [{ kind, id, number: shown, ...(typeof short === 'string' ? { code: short } : {}) }] : [];
    });
}
