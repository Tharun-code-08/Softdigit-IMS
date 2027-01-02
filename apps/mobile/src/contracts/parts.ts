/**
 * Only for tests. An empty list or a null says nothing about what stands in it, so a test that never saw a credit note proves nothing about credit notes.
 * Here stands which parts of a contract an answer had: every list and every object that can be empty, and every field that can be left out.
 */
import { isObject, type Contract, type Shape } from './shape';

type Def = { type: string; innerType?: Shape; element?: Shape; shape?: Record<string, Shape> };
const defOf = (shape: Shape): Def => shape._zod.def as unknown as Def;
const holdsMore = (shape: Shape): boolean => ['object', 'array'].includes(defOf(shape).type);

type See = (part: string, isThere: boolean) => void;

function visit(shape: Shape, place: string, value: unknown, see: See): void {
  const { type, innerType, element, shape: fields } = defOf(shape);
  if (type === 'object' && fields) {
    for (const [name, field] of Object.entries(fields)) visit(field, place ? `${place}.${name}` : name, isObject(value) ? value[name] : undefined, see);
  } else if (type === 'array' && element) {
    const items = Array.isArray(value) ? value : [];
    if (holdsMore(element)) see(place, items.length > 0);
    for (const item of items.length > 0 ? items : [undefined]) visit(element, place, item, see);
  } else if (innerType) {
    if (type === 'optional' || holdsMore(innerType)) see(place, value !== undefined && value !== null);
    visit(innerType, place, value ?? undefined, see);
  }
}

/** Every part of the contract, and whether this answer had it. `value`: the answer without its envelope, or the rows of a list. */
export function partsIn({ answer, pages }: Contract, value: unknown): Map<string, boolean> {
  const parts = new Map<string, boolean>();
  const see: See = (part, isThere) => parts.set(part, isThere || parts.get(part) === true);
  const rows = pages ? (Array.isArray(value) ? value : []) : [value];
  if (pages) see('rows', rows.length > 0);
  for (const row of rows.length > 0 ? rows : [undefined]) visit(answer, '', row, see);
  return parts;
}

/** The kinds of shapes that a contract is made of. */
export function kindsIn(shape: Shape): string[] {
  const { type, innerType, element, shape: fields } = defOf(shape);
  return [type, ...[innerType, element, ...Object.values(fields ?? {})].flatMap((part) => (part ? kindsIn(part) : []))];
}
