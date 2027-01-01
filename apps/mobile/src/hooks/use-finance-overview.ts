import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { toOverview } from '@/lib/accounting-home';
import { shopKey } from '@/lib/working-shop';
import { useAuthStore } from '@/store/authStore';
import { choiceOf, useWorkingShopStore } from '@/store/workingShopStore';

/**
 * The finance overview for Accounting home (mobile 2.1, M2); refreshed when the app comes back to the front. It is always about every shop that the
 * person may see: the route takes none. Only which parts there are hangs on the shop they work in, as a shop can have a module off.
 */
export function useFinanceOverview() {
  const user = useAuthStore((s) => s.user);
  const choice = useWorkingShopStore((s) => choiceOf(s, user));
  return useQuery({
    queryKey: ['finance-overview', user?.id, user?.companyId, shopKey(user, choice)],
    enabled: !!user,
    staleTime: 30_000,
    queryFn: async () => toOverview(unwrapData((await api.get('/finance/overview')).data)),
  });
}
