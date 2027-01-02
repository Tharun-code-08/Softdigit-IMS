/**
 * Where an answer differs from its contract. The app and the tests of the server ask the same thing here. Never a value: only the name of the field, what
 * should stand there, and what kind of thing does.
 */
import { isObject, z, type Contract, type Shape } from './shape';

export type Difference = {
  /** "items.0.gstRate", or "answer" for the whole of it. */
  field: string;
  expected: string;
  got: string;
};

const WORDS: Record<string, string> = { string: 'text', array: 'list' };
const named = (kind: string): string => WORDS[kind] ?? kind;
/** What a value is, without saying what it holds. */
function kindOf(value: unknown): string {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  return named(Array.isArray(value) ? 'array' : typeof value);
}

type Path = readonly PropertyKey[];
const valueAt = (value: unknown, path: Path): unknown => path.reduce<unknown>((found, key) => (typeof found === 'object' && found !== null ? (found as Record<PropertyKey, unknown>)[key] : undefined), value);

function compare(shape: Shape, value: unknown, place: Path = []): Difference[] {
  const read = z.safeParse(shape, value);
  if (read.success) return [];
  return read.error.issues.map((issue) => ({
    field: [...place, ...issue.path].map(String).join('.') || 'answer',
    expected: issue.code === 'invalid_type' ? named(issue.expected) : issue.code === 'custom' ? String(issue.params?.expected ?? 'another') : issue.code,
    got: kindOf(valueAt(value, issue.path)),
  }));
}

/** What the app needs to read a list to its end. With another name here, a list would end after its first page. */
const PAGES = {
  cursor: z.object({ hasMore: z.boolean(), nextCursor: z.nullable(z.string()) }),
  numbers: z.object({ page: z.number(), totalPages: z.number(), total: z.number() }),
  more: z.object({ page: z.number(), hasMore: z.boolean(), total: z.number() }),
  counted: z.object({ page: z.number(), limit: z.number(), total: z.number() }),
} as const;

/** The answer out of the envelope that the server puts around each one, as lib/envelope reads it. */
export const answerIn = (body: unknown): unknown => (isObject(body) && body.data !== undefined ? body.data : body);
/** The rows of a list, and what says how to read on: most routes put that into `meta`, and some beside their rows, which then can stand under `items`. */
export function listIn(body: unknown): { rows: unknown; paging: unknown } {
  const found = answerIn(body);
  if (isObject(found)) for (const rows of [found.data, found.items]) if (Array.isArray(rows)) return { rows, paging: found };
  return { rows: found, paging: isObject(body) ? body.meta : undefined };
}

/** `onlyFirst`: of a list only its first row is looked at. */
export function differences({ answer, pages }: Contract, body: unknown, { onlyFirst = false }: { onlyFirst?: boolean } = {}): Difference[] {
  if (!pages) return compare(answer, answerIn(body));
  const { rows, paging } = listIn(body);
  if (!Array.isArray(rows)) return [{ field: 'rows', expected: 'list', got: kindOf(rows) }];
  const found = (onlyFirst ? rows.slice(0, 1) : rows).flatMap((row: unknown, index) => compare(answer, row, ['rows', index]));
  return pages === 'whole' ? found : [...found, ...compare(PAGES[pages], paging, ['paging'])];
}

const letters = (word: string): string => word.replace(/[^A-Za-z]/g, '');

/** "invoice.one: items.gstRate expected amount, got missing", for a report: letters and dots, without the numbers of the lines. */
export function mismatchText(name: string, { field, expected, got }: Difference): string {
  const place = field.split('.').map(letters).filter(Boolean).join('.');
  return `${name}: ${place} expected ${letters(expected)}, got ${letters(got)}`;
}
