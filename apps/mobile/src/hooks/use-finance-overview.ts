import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { toOverview } from '@/lib/accounting-home';
import { useAuthStore } from '@/store/authStore';

/** The finance overview for Accounting home (mobile 2.1, M2); refreshed when the app comes back to the front. */
export function useFinanceOverview() {
  const user = useAuthStore((s) => s.user);
  return useQuery({
    queryKey: ['finance-overview', user?.id, user?.companyId],
    enabled: !!user,
    staleTime: 30_000,
    queryFn: async () => toOverview(unwrapData((await api.get('/finance/overview')).data)),
  });
}
