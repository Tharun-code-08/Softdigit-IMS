import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { unwrapData } from '@/lib/envelope';
import { GST_RATES, type GstRules } from '@/lib/gst';

/** The company's product categories, in its own order (needs product:read). */
export function useProductCategories(enabled = true) {
  return useQuery({
    queryKey: ['product-categories'],
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/product-categories')).data);
      return (Array.isArray(rows) ? (rows as { name?: unknown }[]) : []).map((row) => String(row.name ?? '')).filter(Boolean);
    },
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** The GST rates the server accepts; the built-in list until it has answered. */
export function useGstRates(): readonly string[] {
  const query = useQuery({
    queryKey: ['gst', 'rates'],
    queryFn: async () => {
      const data = unwrapData<{ rates?: unknown }>((await api.get('/products/gst-rates')).data);
      const rates = Array.isArray(data?.rates) ? data.rates.map(String) : [];
      if (!rates.length) throw new Error('No GST rates were answered.');
      return rates;
    },
    staleTime: 60 * 60_000,
  });
  return query.data ?? GST_RATES;
}

/** The server's rules for the rate it gives a product saved without one. */
export function useGstRules() {
  return useQuery({
    queryKey: ['gst', 'category-rules'],
    queryFn: async () => unwrapData<GstRules>((await api.get('/products/gst-category-rules')).data),
    staleTime: 60 * 60_000,
  });
}

/** The business template the company runs on ("guest-house"), from the phone's settings. */
export function useBusinessTemplate(): string | null {
  return useMobileConfig({ passive: true }).data?.businessTemplate ?? null;
}

export type HsnMatch = { code: string; description: string };

/** HSN codes matching a name or the start of a code (at least three characters), from the GST portal. */
export function useHsnSearch(term: string) {
  const q = term.trim().slice(0, 120);
  return useQuery({
    queryKey: ['gst', 'hsn', q],
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/products/hsn/search', { params: { q } })).data);
      return Array.isArray(rows) ? (rows as HsnMatch[]) : [];
    },
    enabled: q.length >= 3,
    staleTime: 60 * 60_000,
    retry: false,
  });
}
