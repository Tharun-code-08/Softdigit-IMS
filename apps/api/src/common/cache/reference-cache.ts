import { AsyncLocalStorage } from 'async_hooks';
import { TenantContext } from '../tenant/tenant-context';

/**
 * Short in-process cache for data that is read on almost every request and rarely changes: company settings, the plan,
 * regional settings, units, currencies. Never stock, balances or documents.
 *
 * Invalidation does not depend on each caller remembering it: PrismaService reports every write to these models (after
 * the commit, when the write is in a transaction), and a write drops all cached reads of that model. Raw SQL that
 * changes one of them must call `referenceWritten` itself.
 *
 * In-process only, on purpose. The API runs as one process; a copy in Redis could be put back by a slow reader after
 * the write that dropped it. A write made outside this process (a script, another instance) shows within
 * REFERENCE_TTL_MS, the same bound as the suspension check (company-suspension.ts).
 */
export const REFERENCE_TTL_MS = 15_000;
const MAX_ENTRIES = 5_000;

const MODELS = ['Company', 'CompanyFeatureGrant', 'CompanySetting', 'Currency', 'TenantRegionalSettings', 'Uom'] as const;
export type ReferenceModel = (typeof MODELS)[number];

/** Models whose plain `findUnique` PrismaService answers from the cache. */
const CACHED_LOOKUPS: ReadonlySet<string> = new Set<ReferenceModel>(['CompanySetting', 'Currency', 'TenantRegionalSettings']);

const generations = new Map<string, number>(MODELS.map((model) => [model, 0]));
const transactionWrites = new AsyncLocalStorage<Set<string>>();

function bump(model: string): void {
  generations.set(model, (generations.get(model) ?? 0) + 1);
}

/** Drops cached reads of `model`: now, or once the surrounding transaction has ended. Other models are ignored. */
export function referenceWritten(model: string): void {
  if (!generations.has(model)) return;
  const pending = transactionWrites.getStore();
  if (pending) pending.add(model);
  bump(model);
}

/** Runs a transaction; what it wrote is dropped again after it ends, so a read made before the commit is not kept. */
export async function trackReferenceWrites<T>(transaction: () => Promise<T>): Promise<T> {
  const written = new Set<string>();
  try {
    return await transactionWrites.run(written, transaction);
  } finally {
    written.forEach(bump);
  }
}

export function isWriteOperation(operation: string): boolean {
  return !/^(find|count|aggregate|groupBy)/.test(operation);
}

type Entry = { value: Promise<unknown>; expiresAt: number; versions: number[] };

export class ReferenceCache {
  private readonly entries = new Map<string, Entry>();

  /**
   * The cached result of `load`, which reads only `models`. The tenant a query runs as is part of the key, so row-level
   * security still decides what each tenant sees. Reads inside a transaction, or with no tenant context, are not cached.
   * The result is shared between callers: do not change it.
   */
  read<T>(models: readonly ReferenceModel[], key: string, load: () => PromiseLike<T>): Promise<T> {
    const ctx = TenantContext.get();
    if (!ctx || ctx.inRLSTx) return Promise.resolve(load());
    const id = `${ctx.companyId ?? '-'}|${ctx.systemAccess ? 'system' : 'tenant'}|${key}`;
    const versions = models.map((model) => generations.get(model) ?? 0);
    const now = Date.now();
    const hit = this.entries.get(id);
    this.entries.delete(id);
    if (hit && hit.expiresAt > now && hit.versions.every((version, i) => version === versions[i])) {
      this.entries.set(id, hit); // most recently used last
      return hit.value as Promise<T>;
    }
    const entry: Entry = { value: Promise.resolve(load()), expiresAt: now + REFERENCE_TTL_MS, versions };
    this.entries.set(id, entry);
    if (this.entries.size > MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value as string);
    // A failed read is not kept.
    entry.value.catch(() => { if (this.entries.get(id) === entry) this.entries.delete(id); });
    return entry.value as Promise<T>;
  }

  /** The query, answered from the cache when it is a `findUnique` of plain columns on a CACHED_LOOKUPS model. */
  async lookup<T>(model: string, operation: string, args: unknown, load: () => PromiseLike<T>): Promise<T> {
    if (operation !== 'findUnique' || !CACHED_LOOKUPS.has(model) || !plainColumns(args)) return load();
    const row = await this.read([model as ReferenceModel], `${model}:${JSON.stringify(args)}`, load);
    return row && typeof row === 'object' ? { ...row } : row;
  }
}

function plainColumns(args: unknown): boolean {
  const { include, select } = (args ?? {}) as { include?: unknown; select?: Record<string, unknown> };
  return !include && Object.values(select ?? {}).every((value) => typeof value === 'boolean');
}

const caches = new WeakMap<object, ReferenceCache>();

/** `ReferenceCache.read` for a query of `client` (one cache per client). */
export function cachedReference<T>(client: object, models: readonly ReferenceModel[], key: string, load: () => PromiseLike<T>): Promise<T> {
  let cache = caches.get(client);
  if (!cache) caches.set(client, (cache = new ReferenceCache()));
  return cache.read(models, key, load);
}
