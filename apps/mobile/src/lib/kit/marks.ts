import { fieldsUnder, type FieldErrors } from '@/lib/errors';

/**
 * Which fields of a form a refusal is about. The server names fields in its own words ("customerId", "items.2.quantity"), and a
 * form marks its own ones. Pure rules, tested in marks.test.ts.
 */
export type MarkRules = {
  /** The fields of the form for what the server calls something else, such as { items: 'lines' }. It also counts for all that is below the name. */
  names?: Record<string, string>;
  /** The fields that the form can mark. */
  fields: readonly string[];
  /** What it can mark in each line of a list, by the field with the list and in the server's words: { lines: ['quantity', 'unitPrice'] }. */
  lines?: Record<string, readonly string[]>;
  /** The fields that hold several of their own, each with a place for its mark, such as the company's fields: ['own']. */
  groups?: readonly string[];
};

export function ownName(path: string, names: Record<string, string> = {}): string {
  if (names[path] !== undefined) return names[path];
  const above = Object.keys(names).filter((name) => path.startsWith(`${name}.`)).sort((one, other) => other.length - one.length)[0];
  return above === undefined ? path : `${names[above]}${path.slice(above.length)}`;
}

function canMark(name: string, { fields, lines = {}, groups = [] }: MarkRules): boolean {
  if (fields.includes(name) || groups.some((group) => name.startsWith(`${group}.`))) return true;
  const inLine = /^(.+)\.\d+\.([^.]+)$/.exec(name);
  return inLine !== null && (lines[inLine[1]]?.includes(inLine[2]) ?? false);
}

/** `marks`: by the form's own names. `marked`: the server's names of them, which then need not be said again over the button. */
export function marksOf(refused: FieldErrors, rules: MarkRules): { marks: FieldErrors; marked: string[] } {
  const own = Object.entries(refused).map(([path, message]) => ({ path, message, name: ownName(path, rules.names) })).filter(({ name }) => canMark(name, rules));
  return { marks: Object.fromEntries(own.map(({ name, message }) => [name, message])), marked: own.map(({ path }) => path) };
}

const ITEM = /^items\.(\d+)(?=\.)/;
/** A refusal of a form that does not send each of its lines: `placeOf` says where line N of the request stands in it. */
export const atTheirPlaces = (refused: FieldErrors, placeOf: (index: number) => number): FieldErrors =>
  Object.fromEntries(Object.entries(refused).map(([path, message]) => [path.replace(ITEM, (_all, index: string) => `items.${placeOf(Number(index))}`), message]));

/** What is wrong in one line of a list, by the server's names: { quantity: '…' }. */
export const lineMarks = (marks: FieldErrors, list: string, index: number): FieldErrors => fieldsUnder(marks, `${list}.${index}`);

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSameText = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/**
 * The marks that stay once `name` has another value. In a list where no line came or went, only a line that is another one loses
 * its marks, and in a group only the field that is another one.
 */
export function marksAfter(marks: FieldErrors, name: string, before: unknown, after: unknown): FieldErrors {
  const isSameList = Array.isArray(before) && Array.isArray(after) && before.length === after.length;
  const stays = (path: string) => {
    if (path === name) return false;
    if (!path.startsWith(`${name}.`)) return true;
    const [below] = path.slice(name.length + 1).split('.');
    if (isGroup(before) && isGroup(after)) return isSameText(before[below], after[below]);
    return isSameList && Number.isInteger(Number(below)) && isSameText(before[Number(below)], after[Number(below)]);
  };
  return Object.fromEntries(Object.entries(marks).filter(([path]) => stays(path)));
}
