import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { useAuthStore } from '@/store/authStore';

/** `blockedBy` / `requiredPlan` say why a module is not usable (plan, config, role, permission). */
export type MobileConfig = {
  version: number;
  modules: Record<string, { usable: boolean; label: string; blockedBy?: string | null; requiredPlan?: string | null; config: Record<string, unknown> }>;
  /** The apps (Inventory, Accounting, …) this person can open; the phone shows Inventory and Accounting (2.1). */
  apps?: Array<{ id: string; title: string; usable: boolean }>;
  /** The workspace's display settings; `currency` is its accounting currency. */
  regional?: { currency?: string | null };
};
export const routeModule = (path: string): string | undefined => {
  const segment = path.split('/').filter((value) => value && !value.startsWith('('))[0];
  return ({ 'sales-orders': 'sales', 'stock-count': 'warehouse', warehouses: 'warehouse', 'barcode-print': 'products', 'barcode-management': 'products', 'finance-reports': 'accounting' } as Record<string, string>)[segment] ?? (['products', 'suppliers', 'customers', 'invoices', 'purchase-orders', 'goods-receipts', 'goods-issues', 'reports', 'approvals'].includes(segment) ? segment : undefined);
};
export async function fetchMobileConfig(): Promise<MobileConfig> {
  return unwrapData<MobileConfig>((await api.get('/me/config')).data);
}
export function useMobileConfig() {
  const user = useAuthStore((state) => state.user);
  // Mobile P15: refreshed when the app comes back to the front (React Query's focus, wired to the
  // app state in query-lifecycle) and every 60 s, instead of every 5 s.
  return useQuery({ queryKey: ['mobile-config', user?.id, user?.shopId], queryFn: fetchMobileConfig, enabled: !!user, staleTime: 30_000, refetchInterval: 60_000, refetchOnWindowFocus: 'always', retry: false });
}
