import { fieldsUnder, type FieldErrors } from '@/lib/errors';
import { comingOf, coverOf, leftToOrder, type Needed } from '@/lib/low-stock';

/**
 * What a new purchase order or a new material request begins with, when it is opened from what is low. It stands only in the memory: 25 products do not fit into an
 * address, and after a restart nothing is filled in once more. Pure, tested in order-seed.test.ts; hooks/use-order-seed puts it into the form.
 */
export type SeedLine = {
  productId: string;
  name: string;
  quantity: number;
  /** What the person saw of it: how much is coming, and that with the stock. Left out where the server did not say it. */
  onTheWay?: number;
  seen?: number;
};
export type OrderSeed = {
  shopId: string;
  supplier: { id: string; supplierName: string } | null;
  lines: SeedLine[];
  /** Its products are in the form. */
  isTaken?: boolean;
};
export type SeededForm = 'order' | 'request';

/** At least 1: whoever orders although enough is coming says how much. */
export const seedLine = (row: Needed & { productId: string; name: string }): SeedLine => ({ productId: row.productId, name: row.name, quantity: leftToOrder(row) || 1, onTheWay: comingOf(row), seen: coverOf(row) });

/** Where the server did not say what is on its way, nothing was seen. How many there are to order is then a start at best. */
export const unseenSeed = ({ seen: _seen, onTheWay: _onTheWay, ...line }: SeedLine): SeedLine => line;

/** The form opens right after. What is still there later was left behind, such as by a form that did not open. */
const OPENS_WITHIN_MS = 15_000;
const waiting = new Map<SeededForm, { seed: OrderSeed; since: number }>();
export const leaveSeed = (form: SeededForm, seed: OrderSeed, now = Date.now()): void => void waiting.set(form, { seed, since: now });
/** Answers once. */
export function takeSeed(form: SeededForm, now = Date.now()): OrderSeed | null {
  const left = waiting.get(form);
  waiting.delete(form);
  return left && now - left.since < OPENS_WITHIN_MS ? left.seed : null;
}

type Line = { productId?: string };
/** Added to what stands there. A product that is there keeps its line, with what somebody has typed. */
export const withSeeded = <T extends Line>(lines: readonly T[], seeded: readonly T[]): T[] => [...lines, ...seeded.filter((line) => !lines.some(({ productId }) => productId === line.productId))];

const products = (many: number, word = 'product') => `${many} ${word}${many === 1 ? '' : 's'}`;
export type SeedChoice = 'add' | 'new' | 'leave';
/** Asked when something is half typed in the form already. They can only be added to one for the same shop. */
export function halfTypedQuestion(what: string, { lines, isSameShop, many }: { lines: number; isSameShop: boolean; many: number }): { title: string; message: string; choices: { value: SeedChoice; label: string; isDanger?: boolean }[] } {
  const these = many === 1 ? 'this product' : `these ${many} products`;
  return {
    title: `${/^[aeiou]/i.test(what) ? 'An' : 'A'} ${what}${lines > 0 ? ` with ${products(lines, 'line')}` : ''} is half typed`,
    message: isSameShop ? `Add ${these} to it?` : `It is for another shop, so ${these} can’t be added to it.`,
    choices: [
      ...(isSameShop ? [{ value: 'add' as const, label: 'Add to it' }] : []),
      { value: 'new', label: 'Start a new one', isDanger: true },
      { value: 'leave', label: 'Leave it as it is' },
    ],
  };
}
export const finishFirst = (what: string): string => `Finish the ${what} that is open here first. Nothing was added to it.`;
export const notAddedText = (names: readonly string[]): string => `Not added: ${names.join(', ')}. ${names.length === 1 ? 'It is' : 'They are'} switched off, or could not be read.`;

/** The refusal of an order of something that somebody else has ordered since (the server says it by the line). */
export const ORDERED_MEANWHILE = 'ORDERED_MEANWHILE';
/** The lines that it is about, by their place, each with what the server says. `list`: the name of the lines on the server. */
export function linesMeanwhile(fields: FieldErrors, list = 'items'): Map<number, string> {
  const found = Object.entries(fieldsUnder(fields, list)).flatMap(([path, said]): [number, string][] => (/^\d+\./.test(path) ? [[Number(path.split('.')[0]), said]] : []));
  return new Map(found);
}

/** What goes along with the save, so that the server refuses what was ordered meanwhile. Nothing for lines that were added by hand. */
export function lowStockSeen(lines: readonly (Line & { seen?: number })[]): { lowStockSeen?: { productId: string; quantity: number }[] } {
  const seen = lines.flatMap(({ productId, seen: quantity }) => (productId && quantity !== undefined ? [{ productId, quantity }] : []));
  return seen.length > 0 ? { lowStockSeen: seen } : {};
}
