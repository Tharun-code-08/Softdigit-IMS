export type OfflineOperation = {
  id: string; owner: string; shopId: string; config: string;
  path: '/goods-receipts' | '/goods-issues'; payload: Record<string, unknown>;
  state: 'pending' | 'conflict' | 'done'; error?: string; result?: unknown;
};
/**
 * The stamp a queued document carries: the workspace's settings as they were when it was saved. The
 * phone's switched-off sections are left out, so turning one on or off does not send receipts and
 * issues back for review.
 */
export function configFingerprint(config: object): string {
  const { phoneOff: _switches, ...rules } = config as Record<string, unknown>;
  return JSON.stringify(rules);
}

export type QueueStorage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<unknown> };

/** Serialized durable writes; only document intents, never inventory balances. */
export class OfflineQueue {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private storage: QueueStorage, private key: string) {}
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next.catch(() => undefined);
    return next;
  }
  async list(): Promise<OfflineOperation[]> {
    const raw = await this.storage.getItem(this.key);
    if (!raw) return [];
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows)) throw new Error('Offline queue is damaged; retain storage for recovery');
    return rows as OfflineOperation[];
  }
  enqueue(operation: OfflineOperation) {
    return this.serial(async () => {
      const existing = await this.list();
      if (existing.some((row) => row.id === operation.id)) throw new Error('Operation already queued');
      // Bound completed history without ever evicting unresolved work.
      const rows = [...existing.filter((row) => row.state !== 'done'), ...existing.filter((row) => row.state === 'done').slice(-50)];
      if (rows.length >= 500) throw new Error('Offline queue full; reconcile existing operations first');
      rows.push(JSON.parse(JSON.stringify(operation)));
      await this.storage.setItem(this.key, JSON.stringify(rows));
    });
  }
  retry(id: string, owner: string, config: string) {
    return this.serial(async () => {
      const rows = await this.list();
      const row = rows.find((item) => item.id === id && item.owner === owner);
      if (!row || row.state !== 'conflict') throw new Error('Conflict not found');
      row.config = config; row.state = 'pending'; delete row.error;
      await this.storage.setItem(this.key, JSON.stringify(rows));
    });
  }
  sync(owner: string, config: string, send: (operation: OfflineOperation) => Promise<unknown>) {
    return this.serial(async () => {
      const rows = await this.list();
      for (const row of rows) {
        if (row.owner !== owner || row.state !== 'pending') continue;
        if (row.config !== config) {
          row.state = 'conflict'; row.error = 'Configuration changed. Review before retrying.';
        } else {
          try { row.result = await send(row); row.state = 'done'; delete row.error; }
          catch (error) {
            const status = (error as { response?: { status?: number } }).response?.status;
            row.error = error instanceof Error ? error.message : 'Sync failed';
            // 426: this build is too old. The document waits and goes once the app is updated.
            if (status && status >= 400 && status < 500 && status !== 408 && status !== 426 && status !== 429) row.state = 'conflict';
            await this.storage.setItem(this.key, JSON.stringify(rows));
            if (row.state === 'pending') break; // uncertain result: retain the same idempotency key
          }
        }
        await this.storage.setItem(this.key, JSON.stringify(rows));
      }
      return rows;
    });
  }
}
