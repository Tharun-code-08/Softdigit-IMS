import { QueryClient } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import type { Persister } from '@tanstack/react-query-persist-client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LIST_KEPT_MS, QUERY_STALE_TIME } from '@/lib/constants';
import { CRM_ON_THE_WAY } from '@/lib/crm/crm-keys';
import { hrKeys } from '@/lib/hr/hr-keys';
import { openCopy, signCopy } from '@/lib/kept-copy';
import { joinSearches, KEPT_ON_PHONE } from '@/lib/persisted-keys';
import { barcodeKeys, closingKeys, poKeys, posKeys, supplierKeys } from '@/lib/query-keys';
import { mayTryAgain, waitBeforeTry } from '@/lib/retry-rule';
import { forgetTaggedSettings } from '@/lib/settings-tag';
import { useAuthStore } from '@/store/authStore';

/**
 * How long the copy kept on the phone lasts, so that receiving still works after days with no signal. The same
 * time is given to the persister (`maxAge`): a cached answer dropped from memory sooner would leave the copy too.
 */
export const OFFLINE_KEPT_MS = 7 * 24 * 60 * 60_000;
/** Single records: one that is open behind another page does not count as shown, and must not lose what stands on it. */
const RECORD_KEPT_MS = 24 * 60 * 60_000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: QUERY_STALE_TIME.lists,
      gcTime: LIST_KEPT_MS,
      retry: mayTryAgain,
      retryDelay: waitBeforeTry,
    },
  },
});

/** The kinds whose single records stand under [kind, 'detail', …]. Checked against the keys of the app in query-client.test.ts. */
export const RECORD_KINDS = [
  'approvals', 'credit-notes', 'customer-returns', 'customers', 'damaged-stock', 'delivery-notes', 'eway-bills', 'goods-issues', 'goods-receipts', 'invoices',
  'material-requests', 'payments', 'products', 'purchase-orders', 'sales-orders', 'sales-quotations', 'stock-count', 'stock-transfers', 'supplier-bills', 'supplier-returns', 'suppliers',
] as const;
// Of two that fit the later one counts.
for (const kind of RECORD_KINDS) queryClient.setQueryDefaults([kind, 'detail'], { gcTime: RECORD_KEPT_MS });
for (const queryKey of CRM_ON_THE_WAY) queryClient.setQueryDefaults(queryKey, { gcTime: RECORD_KEPT_MS });
/** Pages of figures, and the till: without a signal they go on showing what was read last. */
for (const queryKey of [['finance-overview'], ['party-finance'], posKeys.all, closingKeys.all]) queryClient.setQueryDefaults(queryKey, { gcTime: RECORD_KEPT_MS });
/** What is written to the phone, and what receiving without a signal lives on besides while the app is open. */
for (const queryKey of [...KEPT_ON_PHONE.map((kind) => [kind]), poKeys.all, supplierKeys.all, barcodeKeys.all]) queryClient.setQueryDefaults(queryKey, { gcTime: OFFLINE_KEPT_MS });

/** HR is not kept for days: what no page shows any more leaves the memory after a few minutes. */
const HR_KEPT_MS = 5 * 60_000;
queryClient.setQueryDefaults(hrKeys.all, { gcTime: HR_KEPT_MS });
/** Pay leaves it sooner. */
const PAY_KEPT_MS = 60_000;
queryClient.setQueryDefaults(hrKeys.payroll, { gcTime: PAY_KEPT_MS });
// It has the salaries of before and after, and the ends of account numbers.
queryClient.setQueryDefaults(hrKeys.histories, { gcTime: PAY_KEPT_MS });

const onPhone = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: 'ims-query-cache',
  // Here, as it is written once a second at most, and handed in at every change.
  serialize: (copy) => JSON.stringify(joinSearches(copy)),
});

/**
 * The copy on the phone, which is opened only for whoever it was written for (lib/kept-copy). Who that is, is asked at the moment of reading and
 * writing: the app opens with the saved sign-in, which can end, and be followed by another one, while the copy is on its way.
 */
export const asyncStoragePersister: Persister = {
  persistClient: (copy) => onPhone.persistClient(signCopy(copy, useAuthStore.getState().user)),
  restoreClient: async () => openCopy(await onPhone.restoreClient(), useAuthStore.getState().user),
  removeClient: () => onPhone.removeClient(),
};

/** Drops every cached query, in memory at once and on disk, so the next user starts clean. */
export async function clearQueryCache(): Promise<void> {
  queryClient.clear();
  forgetTaggedSettings();
  try {
    await asyncStoragePersister.removeClient();
  } catch {
    // Storage failures must not block sign-out.
  }
}
