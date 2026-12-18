import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { useAuthStore } from '@/store/authStore';

/** Company setting: line prices include GST, as an MRP does (same key as the web app). */
export const PRICES_INCLUDE_TAX_KEY = 'tax.pricesIncludeTax';

/**
 * Whether new documents take prices as GST-inclusive (MRP): the line total is price × quantity and the GST is worked
 * back out of it. On unless the company switched it off, as on the server and the web.
 */
export function usePricesIncludeTax(): boolean {
  const tenant = useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
  const { data } = useQuery({
    queryKey: ['company-settings', tenant, PRICES_INCLUDE_TAX_KEY],
    queryFn: async () => {
      try {
        const row = unwrapData<{ value?: string } | null>((await api.get(`/company-settings/${PRICES_INCLUDE_TAX_KEY}`)).data);
        return row?.value?.trim().toLowerCase() !== 'false';
      } catch {
        // Not set yet (or not readable by this role): the server's default, inclusive.
        return true;
      }
    },
    staleTime: 5 * 60_000,
  });
  return data ?? true;
}
