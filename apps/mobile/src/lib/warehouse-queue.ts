import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { fetchMobileConfig, type MobileConfig } from '@/hooks/use-mobile-config';
import { OfflineQueue } from './offline-queue';
import { newIdempotencyKey } from './idempotency';
import { queryClient } from './query-client';

/**
 * The document was written to the device queue but has not reached the server
 * yet. Not a failure: it is sent on the next sync and can be followed in Sync status.
 */
export class QueuedOfflineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueuedOfflineError';
  }
}

export const warehouseQueue = new OfflineQueue(AsyncStorage, 'warehouse-intents-v1');
export const configFingerprint = (config: MobileConfig) => JSON.stringify(config);
export const queueOwner = () => {
  const user = useAuthStore.getState().user;
  if (!user) throw new Error('Sign in to reconcile warehouse operations');
  return `${user.id}:${user.shopId ?? 'organization'}`;
};
export async function syncWarehouseQueue() {
  const owner = queueOwner();
  const config = await fetchMobileConfig(); // fail closed when offline or access revoked
  return warehouseQueue.sync(owner, configFingerprint(config), async (operation) => {
    if (queueOwner() !== owner) throw new Error('Session changed');
    const module = operation.path.slice(1);
    if (!config.modules[module]?.usable) throw Object.assign(new Error('Module access revoked'), { response: { status: 403 } });
    return (await api.post(operation.path, operation.payload, { headers: { 'x-idempotency-key': operation.id, 'x-mobile-config-version': String(config.version) } })).data;
  });
}
export async function createWarehouseIntent(path: '/goods-receipts' | '/goods-issues', payload: Record<string, unknown>, id?: string) {
  // New intents require a previously verified config. Once saved, retries survive
  // restarts and preserve the original key after an uncertain network outcome.
  const owner = queueOwner();
  const user = useAuthStore.getState().user!;
  const config = queryClient.getQueryData<MobileConfig>(['mobile-config', user.id, user.shopId]);
  if (!config) throw new Error('Connect once to load your warehouse configuration');
  if (!config.modules[path.slice(1)]?.usable) throw new Error('Module unavailable');
  const operationId = id ?? newIdempotencyKey();
  const existing = (await warehouseQueue.list()).find((row) => row.id === operationId && row.owner === owner);
  if (existing && (existing.path !== path || JSON.stringify(existing.payload) !== JSON.stringify(payload))) throw new Error('This queued operation has different values. Review the original in Sync status before creating a new operation.');
  if (!existing) await warehouseQueue.enqueue({ id: operationId, owner, shopId: String(payload.shopId), config: configFingerprint(config), path, payload, state: 'pending' });
  let rows;
  try { rows = await syncWarehouseQueue(); }
  catch { throw new QueuedOfflineError('Saved on this device. It will be sent when you are back online; track it in Sync status.'); }
  const row = rows.find((item) => item.id === operationId && item.owner === owner);
  if (row?.state === 'done') return row.result;
  // Still pending means the outcome is unknown (timeout, dropped connection): queued, not failed.
  if (row?.state === 'pending') throw new QueuedOfflineError('Saved on this device. It will be sent when the connection is stable; track it in Sync status.');
  throw new Error(row?.error ?? 'Could not save. Open Sync status to review it.');
}
