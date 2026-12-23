import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { editIn, useOptimisticMutation } from '@/lib/optimistic';

const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');

/** Company setting: line prices include GST, as an MRP does. */
export const PRICES_INCLUDE_TAX_KEY = 'tax.pricesIncludeTax';

/**
 * Whether new documents take prices as GST-inclusive (MRP): the bill total is price × quantity and
 * CGST/SGST are worked back out of it. On unless the company switched it off, as on the server.
 */
export function usePricesIncludeTax(): boolean {
  const tenant = useTenant();
  const { data } = useQuery({
    queryKey: ['company-settings', tenant, PRICES_INCLUDE_TAX_KEY],
    queryFn: async () => {
      try {
        const row = apiData<{ value: string }>(await api.get(`/company-settings/${PRICES_INCLUDE_TAX_KEY}`));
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

export function useSetPricesIncludeTax() {
  const tenant = useTenant();
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (value: boolean) => api.put(`/company-settings/${PRICES_INCLUDE_TAX_KEY}`, { value: String(value) }),
    optimistic: (value) => editIn<boolean>(['company-settings', tenant, PRICES_INCLUDE_TAX_KEY], () => value),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['company-settings'] }),
  });
}
