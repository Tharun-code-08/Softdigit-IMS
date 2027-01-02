/**
 * Asks the server for the work copy (lib/work-copy), one request after the other and only for the parts that are old. A part takes the place of the one before only once all
 * its pages have come, so that nobody works with half of it. Tested in work-copy-read.test.ts; hooks/use-work-copy says when it runs.
 */
import { api } from '@/api/client';
import { barcodeList, productList, storageLocationList } from '@/contracts/product';
import { purchaseOrderList } from '@/contracts/purchase-order';
import { supplierList } from '@/contracts/party';
import type { Contract } from '@/contracts/shape';
import type { MobileConfig } from '@/hooks/use-mobile-config';
import { checked } from '@/lib/answer-check';
import { ownerOf } from '@/lib/auth/session-rules';
import { describeError } from '@/lib/errors';
import { listQuery, mergeRows, nextPageAt, readPage, type ListFilters, type ListPage, type PageAt } from '@/lib/paged';
import { hasPermission } from '@/lib/permissions';
import { normalizeProduct } from '@/lib/product-record';
import { serverCan } from '@/lib/server-can';
import { COPY_PARTS, keptCode, keptOrder, keptPlace, keptProduct, keptSupplier, partsFor, type CopyPart, type CopyRow, type KeptOrder } from '@/lib/work-copy';
import { workCopy, type Reading } from '@/lib/work-copy-store';
import { useAuthStore, type AuthUser } from '@/store/authStore';

/** More pages than this are not read: there is no room for them either. */
const MOST_PAGES = 20;
/** While a part is read, something of it can change on this phone. Then it is read once more, and not for ever. */
const TRIES = 2;

/** Somebody else is signed in by now. */
class NotTheirs extends Error {}

type List<T> = {
  path: string;
  params?: ListFilters;
  pageSize: number;
  sizeParam?: 'limit' | 'take';
  /** False: it comes as a whole. */
  paged?: boolean;
  map: (raw: unknown) => T;
  idOf: (row: T) => string;
  contract?: Contract;
  /** Enough rows, for a list of which only the first count. */
  enough?: number;
};

async function readWhole<T>({ path, params, pageSize, sizeParam = 'limit', paged = true, map, idOf, contract, enough = Infinity }: List<T>, reading: Reading): Promise<{ rows: T[]; isCut: boolean }> {
  const pages: ListPage<T>[] = [];
  const asked: PageAt[] = [];
  let many = 0;
  let at: PageAt = null;
  for (;;) {
    const { data }: { data: unknown } = await api.get(path, { params: listQuery({ params, paged, sizeParam, pageSize }, at) });
    if (!workCopy.isStill(reading)) throw new NotTheirs();
    if (contract && at === null) checked(contract, data);
    const page: ListPage<T> = readPage(data, map, at);
    pages.push(page);
    asked.push(at);
    many += page.items.length;
    const next: PageAt | undefined = paged ? nextPageAt(page, asked) : undefined;
    const isFull = pages.length >= MOST_PAGES || many >= enough;
    if (next === undefined || isFull) return { rows: mergeRows(pages, idOf), isCut: next !== undefined };
    at = next;
  }
}

type Settings = Pick<MobileConfig, 'modules' | 'serverCan'>;
const idOf = ({ id }: { id: string }): string => id;
/** In this order: what is received in part between two answers then stands in both, and not in none. */
const ORDER_STATES = ['CONFIRMED', 'PARTIALLY_RECEIVED'] as const;

/** Without a shop each of these lists holds those of every shop that the person may use. */
const READERS: { [P in CopyPart]: (settings: Settings, reading: Reading) => Promise<{ rows: CopyRow[P][]; isCut: boolean }> } = {
  products: (_settings, reading) => readWhole({ path: '/products', params: { is_active: true }, pageSize: 500, map: (raw) => keptProduct(normalizeProduct(raw)), idOf, contract: productList }, reading),
  // An older server does not say how many pieces are in a pack.
  codes: (settings, reading) => readWhole({ path: '/barcodes', pageSize: 500, map: keptCode, idOf: ({ code }) => code, ...(serverCan(settings, 'barcode-units') ? { contract: barcodeList } : {}) }, reading),
  places: (_settings, reading) => readWhole({ path: '/storage-locations', paged: false, pageSize: 500, map: keptPlace, idOf, contract: storageLocationList }, reading),
  async orders(settings, reading) {
    const read: { rows: KeptOrder[]; isCut: boolean }[] = [];
    for (const lifecycle of serverCan(settings, 'orders-to-receive') ? ['TO_RECEIVE'] : ORDER_STATES) read.push(await readWhole({ path: '/purchase-orders', params: { lifecycle }, pageSize: 100, map: keptOrder, idOf, contract: purchaseOrderList, enough: 150 }, reading));
    // The later answer counts.
    const rows = new Map(read.flatMap((list) => list.rows).map((order) => [order.id, order]));
    return { rows: [...rows.values()], isCut: read.some(({ isCut }) => isCut) };
  },
  suppliers: (_settings, reading) => readWhole({ path: '/suppliers', params: { is_active: 'true' }, pageSize: 100, sizeParam: 'take', map: keptSupplier, idOf, contract: supplierList, enough: 1_000 }, reading),
};

async function updatePart<P extends CopyPart>(part: P, settings: Settings): Promise<void> {
  for (let tried = 1; ; tried += 1) {
    const reading = workCopy.begin();
    const { rows, isCut } = await READERS[part](settings, reading);
    const isBehind = workCopy.hasChanged(part, reading);
    if (isBehind && tried < TRIES) continue;
    await workCopy.put(part, rows, reading, isCut);
    if (isBehind) await workCopy.markOld(part);
    return;
  }
}

export type CopyAsk = {
  user: AuthUser;
  settings: Settings;
  /** Only these. Left out: all of them. */
  parts?: readonly CopyPart[];
  /** Also what is not old yet: somebody has asked for it. */
  isAsked?: boolean;
};
/** The parts that this person may have here. */
export const partsOf = ({ user, settings }: Pick<CopyAsk, 'user' | 'settings'>): CopyPart[] =>
  partsFor({ can: (permission) => hasPermission(user, permission), usable: (module) => settings.modules?.[module]?.usable === true });

/** Signed out, too many questions, or too old an app. */
const OVER: ReadonlySet<number> = new Set([401, 426, 429]);

async function run({ user, settings, parts = COPY_PARTS, isAsked = false }: CopyAsk): Promise<void> {
  await workCopy.open();
  // It can have waited for another reading. What this person may see says nothing about somebody else.
  if (ownerOf(useAuthStore.getState().user) !== ownerOf(user)) return;
  const allowed = partsOf({ user, settings });
  const started = workCopy.begin();
  let problem: unknown = null;
  for (const part of parts) {
    if (!workCopy.isStill(started)) return;
    if (!allowed.includes(part)) await workCopy.drop(part, started);
    else if (isAsked || !workCopy.isNew(part)) {
      try {
        await updatePart(part, settings);
      } catch (error) {
        if (error instanceof NotTheirs) return;
        const { status } = describeError(error);
        // The others would fail too.
        if (status === undefined || OVER.has(status)) throw error;
        // Not for them: it goes. What the server could not answer stays as it was. The other parts are still read.
        if (status === 403 || status === 404) await workCopy.drop(part, started);
        else problem ??= error;
      }
    }
  }
  if (problem) throw problem;
}

let running: Promise<unknown> = Promise.resolve();
/** Brings the work copy up to date, after what is being read already. Throws when something could not be read: what was there of it stays. */
export function updateWorkCopy(ask: CopyAsk): Promise<void> {
  const next = running.then(() => run(ask));
  running = next.catch(() => undefined);
  return next;
}
