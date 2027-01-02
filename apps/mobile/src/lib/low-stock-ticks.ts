import { formatCurrency } from '@/lib/format';
import { comingOf, comingText, leftToOrder, type LowStockRow } from '@/lib/low-stock';

/**
 * The products that are ticked on the page "Low stock", to be ordered together: for one shop, and from one supplier. Each is kept as it stood when it was ticked,
 * so that a search or another filter does not take it out. Pure, tested in low-stock-ticks.test.ts.
 */
export type Ticks = ReadonlyMap<string, LowStockRow>;
export const NO_TICKS: Ticks = new Map();

/** The form reads each product by itself, and the server lets a person ask only so often in a minute. */
export const MOST_AT_ONCE = 25;

/** A product can be low in two shops, and its place in the list changes each time that it is read. */
export const tickKey = ({ productId, shopId }: Pick<LowStockRow, 'productId' | 'shopId'>): string => `${productId}:${shopId ?? ''}`;
/** The shop that the order will be for: that of the first one. */
export const tickedShop = (ticks: Ticks): string | null => [...ticks.values()][0]?.shopId ?? null;

/** Why this one cannot be ticked beside the others, or null. */
export function whyNotTicked(row: LowStockRow, ticks: Ticks): string | null {
  if (!row.shopId) return 'The shop of this product is not known.';
  if (ticks.size > 0 && tickedShop(ticks) !== row.shopId) return 'One order is for one shop.';
  return ticks.size >= MOST_AT_ONCE && !ticks.has(tickKey(row)) ? `At most ${MOST_AT_ONCE} products at a time.` : null;
}

export function withTick(ticks: Ticks, row: LowStockRow): Ticks {
  return whyNotTicked(row, ticks) ? ticks : new Map([...ticks, [tickKey(row), row]]);
}
export const withoutTicks = (ticks: Ticks, rows: readonly Pick<LowStockRow, 'productId' | 'shopId'>[]): Ticks => {
  const gone = new Set(rows.map(tickKey));
  return new Map([...ticks].filter(([key]) => !gone.has(key)));
};

/** What "Tick all" adds: what is for the same shop, and has nothing on its way and nothing asked for. */
export function allToTick(rows: readonly LowStockRow[], ticks: Ticks): LowStockRow[] {
  const free = rows.filter((row) => row.shopId && comingOf(row) === 0 && !ticks.has(tickKey(row)));
  const shopId = tickedShop(ticks) ?? free[0]?.shopId;
  return free.filter((row) => row.shopId === shopId).slice(0, MOST_AT_ONCE - ticks.size);
}

const asRead = ({ at: _at, ...row }: LowStockRow): string => JSON.stringify(row);
/**
 * The ticks once the list was read again. What was ordered or asked for since does not stay ticked, and anything else is taken as it stands now: the list shows that, and
 * as much is ordered. The same map again when nothing is another thing.
 */
export function stillToTick(ticks: Ticks, rows: readonly LowStockRow[]): Ticks {
  const now = new Map(rows.map((row) => [tickKey(row), row]));
  const kept = [...ticks].flatMap(([key, ticked]): [string, LowStockRow][] => {
    const row = now.get(key) ?? ticked;
    return comingOf(row) === comingOf(ticked) ? [[key, row]] : [];
  });
  return kept.length === ticks.size && kept.every(([key, row]) => asRead(row) === asRead(ticks.get(key)!)) ? ticks : new Map(kept);
}

export type LastSeller = { key: string; id: string | null; name: string; rows: LowStockRow[] };
/** Who sold them last, each with his products: whoever sold most of them first. Those that nobody is known for are in none. */
export function lastSellers(rows: readonly LowStockRow[]): LastSeller[] {
  const sellers = new Map<string, LastSeller>();
  for (const row of rows) {
    if (!row.lastSupplier) continue;
    const { id, name } = row.lastSupplier;
    const key = id ?? `name:${name}`;
    const seller = sellers.get(key) ?? { key, id, name, rows: [] };
    seller.rows.push(row);
    sellers.set(key, seller);
  }
  return [...sellers.values()].sort((one, other) => other.rows.length - one.rows.length || one.name.localeCompare(other.name));
}

const ANY = '';
/**
 * From whom, when they came from more than one: one order goes to one supplier, and what is not his stays ticked for the next. Null when there is nothing to ask:
 * then all of them go on one order, from the only one who is known.
 */
export function sellerChoices(rows: readonly LowStockRow[]): { value: string; label: string; description: string }[] | null {
  const sellers = lastSellers(rows);
  if (sellers.length < 2) return null;
  const count = (many: number) => `${many} of ${rows.length} products`;
  return [
    ...sellers.map(({ key, name, rows: his }) => ({ value: key, label: name, description: [count(his.length), his.length === 1 && his[0].lastRate !== null ? `last at ${formatCurrency(his[0].lastRate)}` : null].filter(Boolean).join(', ') })),
    { value: ANY, label: 'Choose another', description: `All ${rows.length} products on one order` },
  ];
}
/** What goes onto the order, and from whom. `chosen`: of `sellerChoices`, or left out where nothing was asked. Somebody who is not in the list of suppliers any more is not filled in. */
export function toOrderFrom(rows: readonly LowStockRow[], chosen?: string): { rows: readonly LowStockRow[]; supplier: { id: string; supplierName: string } | null } {
  const sellers = lastSellers(rows);
  const seller = chosen === undefined ? (sellers.length === 1 ? sellers[0] : undefined) : sellers.find(({ key }) => key === chosen);
  return { rows: chosen && seller ? seller.rows : rows, supplier: seller?.id ? { id: seller.id, supplierName: seller.name } : null };
}

/** "3 products" */
export const tickedText = (ticks: Ticks): string => `${ticks.size} product${ticks.size === 1 ? '' : 's'}`;
/** Enough of it is coming already. */
export const isCovered = (row: LowStockRow): boolean => leftToOrder(row) === 0;
/** Asked before more is ordered of such a one. */
export const coveredQuestion = (row: LowStockRow) => ({ title: `Order more of ${row.name || row.productCode}?`, message: `${comingText(row)}. With that there is enough.`, confirmLabel: 'Order more', icon: 'time-outline' as const });
