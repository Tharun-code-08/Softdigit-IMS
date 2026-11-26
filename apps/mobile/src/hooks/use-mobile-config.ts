import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { useAuthStore } from '@/store/authStore';

/** `blockedBy` / `requiredPlan` say why a module is not usable (plan, config, role, permission). */
export type MobileConfig = { version: number; modules: Record<string, { usable: boolean; label: string; blockedBy?: string | null; requiredPlan?: string | null; config: Record<string, unknown> }> };
export const routeModule = (path: string): string | undefined => {
  const segment = path.split('/').filter((value) => value && !value.startsWith('('))[0];
  return ({ 'sales-orders': 'sales', 'stock-count': 'warehouse', warehouses: 'warehouse', 'barcode-print': 'products', 'barcode-management': 'products' } as Record<string, string>)[segment] ?? (['products', 'suppliers', 'customers', 'invoices', 'purchase-orders', 'goods-receipts', 'goods-issues', 'reports', 'approvals'].includes(segment) ? segment : undefined);
};
export async function fetchMobileConfig(): Promise<MobileConfig> {
  return unwrapData<MobileConfig>((await api.get('/me/config')).data);
}
export function useMobileConfig() {
  const user = useAuthStore((state) => state.user);
  return useQuery({ queryKey: ['mobile-config', user?.id, user?.shopId], queryFn: fetchMobileConfig, enabled: !!user, staleTime: 0, refetchInterval: 5000, retry: false });
}
