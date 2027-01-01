import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useDebounce } from '@/hooks/use-debounce';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { getApiErrorMessage } from '@/lib/api-error';
import { priceRequest, ratesOf, withRates } from '@/lib/documents/line-prices';
import type { SaleLineDraft } from '@/lib/documents/sale-lines';
import { unwrapData } from '@/lib/envelope';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/**
 * The prices of an order's or quotation's lines where none was typed, from the server's price lists
 * and rules (only where pricing is on). `lines` are the ones to send; while `ready` is false the
 * prices are not the server's yet, so nothing is previewed or saved.
 */
export function useLinePrices(input: { customerId?: string; shopId?: string; date?: string; lines: SaleLineDraft[] }) {
  const config = useMobileConfig();
  const user = useAuthStore((s) => s.user);
  const online = useIsOnline();
  const on = config.data?.modules?.pricing?.usable === true && hasPermission(user, 'product:read');
  const request = on ? priceRequest(input, input.lines) : null;
  const wanted = request ? JSON.stringify(request) : null;
  const settled = useDebounce(wanted, 400);
  const query = useQuery({
    queryKey: ['line-prices', settled],
    queryFn: async () => ratesOf(unwrapData((await api.post('/pricing/resolve', JSON.parse(settled as string))).data)),
    enabled: online && settled !== null,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 30_000,
  });
  // Only rates asked for exactly these lines, customer and date are sent.
  const current = wanted === null || (settled === wanted && query.isSuccess && !query.isPlaceholderData && !query.isFetching);
  const rates: Record<string, number> = wanted === null ? {} : (query.data ?? {});
  return {
    lines: current ? withRates(input.lines, rates) : input.lines,
    /** For the price boxes: what an untyped price will be. */
    rates,
    ready: !config.isLoading && current,
    problem: query.isError && settled === wanted ? getApiErrorMessage(query.error, 'Could not get the prices.') : null,
  };
}
