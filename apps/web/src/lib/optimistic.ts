import {
  useMutation,
  useQueryClient,
  type Query,
  type QueryClient,
  type QueryKey,
  type UseMutationOptions,
  type UseMutationResult,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/lib/api-error';

/**
 * Optimistic updates: show a change at once, take it back if the server refuses it.
 *
 * Each pending mutation is a *layer* over the last data the server gave a query. What is on screen is always
 * "server data + every pending layer", so:
 *  - a failed mutation removes only its own layer; others still in flight keep showing;
 *  - a refetch that lands while a change is pending becomes the new server data under the layers, not over them;
 *  - with no layer left, the server data is back exactly as it was.
 */

/** Pure: returns new data, or the same reference when it has nothing to change there. */
export type Updater = ((data: unknown) => unknown) & {
  /** Must not run again on data that may already include the change (adding a row, moving a counter). */
  once?: boolean;
  /** Once saved, puts what the server answered (its id, its code) in place of the guess. */
  saved?: (result: unknown) => Updater;
};

export type OptimisticPatch = {
  /** Prefix: every cached query under it is offered to `update`. */
  key: QueryKey;
  exact?: boolean;
  update: Updater;
};

type Layer = { update: Updater; rebased: boolean };
type Entry = { query: Query; base: unknown; layers: Layer[] };
type Store = { entries: Map<string, Entry>; writing: boolean; unsubscribe?: () => void };

export type OptimisticContext = { applied: { query: Query; layer: Layer }[] };

const stores = new WeakMap<QueryClient, Store>();

function storeOf(qc: QueryClient): Store {
  let store = stores.get(qc);
  if (!store) stores.set(qc, (store = { entries: new Map(), writing: false }));
  return store;
}

function run(update: Updater, data: unknown): unknown {
  try {
    return update(data);
  } catch {
    // An unexpected shape in the cache must never stop the save itself.
    return data;
  }
}

/** False once the cache was cleared (sign-out, workspace switch): old data must not be written back. */
const isLive = (qc: QueryClient, query: Query) => qc.getQueryCache().get(query.queryHash) === query;

function render(qc: QueryClient, store: Store, entry: Entry) {
  if (!isLive(qc, entry.query)) return;
  const data = entry.layers.reduce((current, layer) => run(layer.update, current), entry.base);
  store.writing = true;
  try {
    // Keep the fetch time: a local change does not make the server data any fresher.
    qc.setQueryData(entry.query.queryKey, data, { updatedAt: entry.query.state.dataUpdatedAt });
  } finally {
    store.writing = false;
  }
}

function watch(qc: QueryClient, store: Store) {
  store.unsubscribe ??= qc.getQueryCache().subscribe((event) => {
    if (store.writing || event.type !== 'updated' || event.action.type !== 'success') return;
    const entry = store.entries.get(event.query.queryHash);
    if (!entry || entry.query !== event.query) return;
    entry.base = event.query.state.data;
    for (const layer of entry.layers) layer.rebased = true;
    render(qc, store, entry);
  });
}

export async function applyOptimistic(qc: QueryClient, patches: OptimisticPatch[]): Promise<OptimisticContext> {
  const store = storeOf(qc);
  const touches = (query: Query, patch: OptimisticPatch) => query.state.data !== undefined && run(patch.update, query.state.data) !== query.state.data;
  // Fetches already under way would land with the old data after the save. A query still loading for the first
  // time is left alone: nothing of it is on screen, and stopping it would leave it loading for ever.
  await Promise.all(
    patches.map((patch) => qc.cancelQueries({ queryKey: patch.key, exact: patch.exact, predicate: (query) => touches(query, patch) })),
  );
  const context: OptimisticContext = { applied: [] };
  for (const patch of patches) {
    for (const query of qc.getQueryCache().findAll({ queryKey: patch.key, exact: patch.exact })) {
      if (!touches(query, patch)) continue;
      let entry = store.entries.get(query.queryHash);
      if (!entry || entry.query !== query) store.entries.set(query.queryHash, (entry = { query, base: query.state.data, layers: [] }));
      const layer: Layer = { update: patch.update, rebased: false };
      entry.layers.push(layer);
      context.applied.push({ query, layer });
      watch(qc, store);
      render(qc, store, entry);
    }
  }
  return context;
}

function removeLayers(qc: QueryClient, context: OptimisticContext, keep: boolean, result?: unknown) {
  const store = storeOf(qc);
  for (const { query, layer } of context.applied) {
    const entry = store.entries.get(query.queryHash);
    if (!entry || entry.query !== query || !entry.layers.includes(layer)) continue;
    entry.layers = entry.layers.filter((other) => other !== layer);
    // Saved: the change is server data from now on, unless a newer answer already brought it.
    if (keep && !(layer.rebased && layer.update.once)) entry.base = run(layer.update.saved?.(result) ?? layer.update, entry.base);
    render(qc, store, entry);
    if (!entry.layers.length) store.entries.delete(query.queryHash);
  }
  if (!store.entries.size) {
    store.unsubscribe?.();
    store.unsubscribe = undefined;
  }
}

/** The save worked: keep the change. */
export const commitOptimistic = (qc: QueryClient, context: OptimisticContext, result?: unknown) => removeLayers(qc, context, true, result);

/** The save failed: take back this change only, then ask the server for the truth. */
export function rollbackOptimistic(qc: QueryClient, context: OptimisticContext, refetch = true) {
  removeLayers(qc, context, false);
  if (refetch) refetchApplied(qc, context);
}

function refetchApplied(qc: QueryClient, context: OptimisticContext, only: (query: Query) => boolean = () => true) {
  const queries = new Set(context.applied.map(({ query }) => query).filter((query) => isLive(qc, query) && only(query)));
  if (queries.size) void qc.invalidateQueries({ predicate: (query) => queries.has(query) });
}

export type OptimisticMutationOptions<TData, TVariables> = Omit<
  UseMutationOptions<TData, Error, TVariables, OptimisticContext>,
  'onMutate'
> & {
  /** What the screen should show at once. Leave it out for changes only the server can work out. */
  optimistic?: (variables: TVariables) => OptimisticPatch[];
  /** Shown when the save fails. Set it where no caller reports the error, so nothing is taken back silently. */
  errorMessage?: string;
  /** False where the change is all there is to know and a refetch could disturb the screen, such as a chat being written. */
  refetch?: boolean;
};

/** useMutation whose change shows at once. The other callbacks work as in useMutation. */
export function useOptimisticMutation<TData = unknown, TVariables = void>({
  optimistic,
  errorMessage,
  refetch = true,
  ...options
}: OptimisticMutationOptions<TData, TVariables>): UseMutationResult<TData, Error, TVariables, OptimisticContext> {
  const qc = useQueryClient();
  return useMutation<TData, Error, TVariables, OptimisticContext>({
    ...options,
    onMutate: (variables) => applyOptimistic(qc, optimistic?.(variables) ?? []),
    onSuccess: async (...args) => {
      const context = args[2];
      commitOptimistic(qc, context, args[0]);
      const committedAt = new Map(context.applied.map(({ query }) => [query, query.state.dataUpdateCount]));
      await options.onSuccess?.(...args);
      // Whatever the hook did not refresh or replace itself still needs the server's version.
      if (refetch) refetchApplied(qc, context, (query) => query.state.fetchStatus === 'idle' && !query.state.isInvalidated && query.state.dataUpdateCount === committedAt.get(query));
    },
    onError: async (...args) => {
      if (args[2]) rollbackOptimistic(qc, args[2], refetch);
      if (errorMessage) toast.error(getApiErrorMessage(args[0], errorMessage));
      await options.onError?.(...args);
    },
  });
}

/* ---------- Updaters for the shapes the API answers with ---------- */

type Row = Record<string, unknown>;
const isObject = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Keys that hold the rows of a list answer: `{ data, meta }`, `{ items, meta }`, `{ rows, totals }`. */
const LIST_KEYS = ['items', 'data', 'rows'] as const;

/**
 * Runs `change` on the rows of a cached list: a plain array, a list envelope (one that repeats its rows under two
 * keys stays in step) or an infinite query's pages. `total` follows the number of rows added or removed.
 * With `everyList`, also the lists an answer keeps under names of its own, such as `{ keys, limit }`; only for
 * changes that look a row up by its id.
 */
export function updateRows(data: unknown, change: (rows: unknown[]) => unknown[], everyList = false): unknown {
  if (Array.isArray(data)) return change(data);
  if (!isObject(data)) return data;
  if (Array.isArray(data.pages)) {
    const pages = data.pages.map((page) => updateRows(page, change, everyList));
    return pages.some((page, i) => page !== (data.pages as unknown[])[i]) ? { ...data, pages } : data;
  }
  const next: Row = { ...data };
  let delta = 0;
  let changed = false;
  for (const key of everyList ? Object.keys(data) : LIST_KEYS) {
    const rows = data[key];
    if (!Array.isArray(rows)) continue;
    const updated = change(rows);
    if (updated === rows) continue;
    changed = true;
    if ((LIST_KEYS as readonly string[]).includes(key)) delta = updated.length - rows.length;
    next[key] = updated;
  }
  if (!changed) return data;
  if (delta) {
    if (typeof data.total === 'number') next.total = Math.max(0, data.total + delta);
    if (isObject(data.meta) && typeof data.meta.total === 'number') next.meta = { ...data.meta, total: Math.max(0, data.meta.total + delta) };
  }
  return next;
}

const isPlain = (value: unknown) => value === null || typeof value !== 'object' || (Array.isArray(value) && value.every((v) => typeof v === 'string'));

/**
 * The part of a save that can be shown on a row: fields the row already has, simple values only. Lines and related
 * records are left to the server, because the saved form of them is not the shape the lists show.
 */
export function mergeKnown<T>(row: T, changes: object): T {
  if (!isObject(row)) return row;
  const next: Row = { ...row };
  let changed = false;
  for (const [key, given] of Object.entries(changes)) {
    if (given === undefined || !(key in row) || !isPlain(given) || !isPlain(row[key])) continue;
    // Amounts come back as text on many records while forms send numbers: keep the type the screen expects.
    const value = typeof row[key] === 'string' && typeof given === 'number' ? String(given) : given;
    if (Object.is(row[key], value)) continue;
    next[key] = value;
    changed = true;
  }
  return changed ? (next as T) : row;
}

type Match = string | ((row: Row) => boolean);
const matcher = (match: Match) => (row: unknown): row is Row => isObject(row) && (typeof match === 'string' ? row.id === match : match(row));

/** Changes the matching row in lists, and the record itself where a query holds just that one. */
export function patchRow(match: Match, changes: object | ((row: Row) => object)): Updater {
  const matches = matcher(match);
  const patch = (row: Row) => mergeKnown(row, typeof changes === 'function' ? changes(row) : changes);
  return (data) => {
    if (matches(data)) return patch(data);
    return updateRows(data, (rows) => {
      const next = rows.map((row) => (matches(row) ? patch(row) : row));
      return next.some((row, i) => row !== rows[i]) ? next : rows;
    }, true);
  };
}

export function removeRow(match: Match): Updater {
  const matches = matcher(match);
  return (data) => updateRows(data, (rows) => (rows.some(matches) ? rows.filter((row) => !matches(row)) : rows), true);
}

/** Id of a row the server has not numbered yet. */
export const tempId = () => `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
export const isTempId = (id: unknown) => typeof id === 'string' && id.startsWith('optimistic-');

/** Adds a row to a list (the first page of an infinite one). Never to a list that already has it. */
export function addRow(row: { id: string }, at: 'start' | 'end' = 'end'): Updater {
  const add = (rows: unknown[]) => (rows.some((r) => isObject(r) && r.id === row.id) ? rows : at === 'start' ? [row, ...rows] : [...rows, row]);
  const update: Updater = (data) => {
    if (isObject(data) && Array.isArray(data.pages) && data.pages.length) {
      const [first, ...rest] = data.pages as unknown[];
      const next = updateRows(first, add);
      return next === first ? data : { ...data, pages: [next, ...rest] };
    }
    return updateRows(data, add);
  };
  update.once = true;
  update.saved = (result) => (isObject(result) && typeof result.id === 'string' ? addRow({ ...row, ...result, id: result.id }, at) : update);
  return update;
}

/** Merges into a query that holds one object (settings, preferences), whatever its id. */
export const patchObject = (changes: object): Updater => (data) => mergeKnown(data, changes);

/** Runs an updater on a list inside each row, such as the values of an attribute. */
export function within(field: string, update: Updater): Updater {
  const nested: Updater = (data) =>
    updateRows(
      data,
      (rows) => {
        const next = rows.map((row) => {
          if (!isObject(row) || !Array.isArray(row[field])) return row;
          const inner = update(row[field]);
          return inner === row[field] ? row : { ...row, [field]: inner };
        });
        return next.some((row, i) => row !== rows[i]) ? next : rows;
      },
      true,
    );
  nested.once = update.once;
  if (update.saved) nested.saved = (result) => within(field, update.saved!(result));
  return nested;
}

/** Same as `within`, for one row only. */
export const withinRow = (id: string, field: string, update: Updater): Updater => {
  const inner = within(field, update);
  const only: Updater = (data) => updateRows(data, (rows) => rows.map((row) => (isObject(row) && row.id === id ? (inner([row]) as unknown[])[0] : row)));
  only.once = update.once;
  return only;
};

/** For a counter: runs once per change and never again on a fresher count. */
export function countBy(change: (count: number) => number): Updater {
  const update: Updater = (data) => (typeof data === 'number' ? Math.max(0, change(data)) : data);
  update.once = true;
  return update;
}

/** An updater for one known shape. */
export const edit = <T>(change: (data: T) => T): Updater => (data) => change(data as T);

/** A row to show while a new record is being saved. */
export const draftRow = <T extends object>(values: T): T & { id: string } => ({ ...values, id: tempId() });

/* Shorthands for the usual hooks: one key prefix, one record. */
export const patchIn = (key: QueryKey, match: Match, changes: object | ((row: Row) => object)): OptimisticPatch[] => [{ key, update: patchRow(match, changes) }];
export const removeIn = (key: QueryKey, match: Match): OptimisticPatch[] => [{ key, update: removeRow(match) }];
export const editIn = <T>(key: QueryKey, change: (data: T) => T, exact = false): OptimisticPatch[] => [{ key, exact, update: edit(change) }];
export const addIn = (key: QueryKey, row: { id: string }, at?: 'start' | 'end', exact = false): OptimisticPatch[] => [{ key, exact, update: addRow(row, at) }];
export const mergeIn = (key: QueryKey, changes: object, exact = false): OptimisticPatch[] => [{ key, exact, update: patchObject(changes) }];
