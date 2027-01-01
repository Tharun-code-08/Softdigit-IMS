import { useMemo } from 'react';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import type { Named } from './types';

/** What this person may do with leads. It only decides what is shown: the server checks every request itself. */
export function useCrmAccess() {
  const user = useAuthStore((s) => s.user);
  return useMemo(() => {
    const can = (right: string) => hasPermission(user, `crm_lead:${right}`);
    const shops: Named[] = (user?.shops ?? []).map((shop) => ({ id: shop.id, name: shop.shopName }));
    return {
      userId: user?.id ?? '',
      shops,
      /** The shop a new lead goes to unless another is chosen: the one the person works in now. */
      homeShopId: shops.find((shop) => shop.id === user?.shopId)?.id ?? shops[0]?.id ?? null,
      /** Only the owner deletes the data of a person. */
      owner: user?.role === 'OWNER',
      /** May see customers, which everything after a sale needs. */
      customers: hasPermission(user, 'shop:read'),
      write: can('write'),
      manage: can('manage'),
      company: can('company'),
      convert: can('convert'),
      quote: can('quote'),
      /** Customers are shop data: after the sale and campaigns need this right too. */
      customers: hasPermission(user, 'shop:read'),
      import: can('import'),
      export: can('export'),
    };
  }, [user]);
}
