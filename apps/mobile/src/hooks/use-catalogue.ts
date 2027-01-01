import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { freeCategoryCode, sameCategory, toCategories, type Category } from '@/lib/categories';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { GST_RATES, type GstRules } from '@/lib/gst';
import { catalogueKeys } from '@/lib/query-keys';

const fetchCategories = async (): Promise<Category[]> => toCategories(unwrapData<unknown>((await api.get('/product-categories')).data));
const CATEGORIES = { queryKey: catalogueKeys.categories, queryFn: fetchCategories, staleTime: 5 * 60_000 };
const namesOf = (categories: Category[]): string[] => categories.map(({ name }) => name);

/** The company's product categories, in its own order (needs product:read). */
export const useCategories = (enabled = true) => useQuery({ ...CATEGORIES, enabled });
/** The names of them, for a choice. */
export const useProductCategories = (enabled = true) => useQuery({ ...CATEGORIES, enabled, select: namesOf });

/**
 * Adds a category, or gives back the one of that name: so a second try after a lost answer does not fail, and neither does one
 * that a colleague was faster with.
 */
export async function postCategory(given: { name: string; defaultHsnCode?: string }): Promise<Category> {
  const post = async (body: object): Promise<Category> => toCategories([unwrapData((await api.post('/product-categories', body)).data)])[0] ?? { id: '', code: '', defaultHsnCode: null, ...given };
  try {
    return await post(given);
  } catch (error) {
    if (describeError(error).status !== 409) throw error;
    const categories = await fetchCategories();
    // Another name that begins alike has the code that the server would give this one.
    return sameCategory(categories, given.name) ?? post({ ...given, code: freeCategoryCode(categories, given.name) });
  }
}

/** The units that the company has set up and uses. Empty while they have not been read, and where there are none. */
export function useUnits(): readonly { code: string; name: string }[] {
  const { data } = useQuery({
    queryKey: catalogueKeys.units,
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/uoms')).data);
      return (Array.isArray(rows) ? (rows as { code?: unknown; name?: unknown; isActive?: unknown }[]) : [])
        .filter(({ code, isActive }) => typeof code === 'string' && code.trim() !== '' && isActive !== false)
        .map(({ code, name }) => ({ code: String(code), name: String(name ?? code) }));
    },
    staleTime: 60 * 60_000,
  });
  return data ?? NO_UNITS;
}
const NO_UNITS: readonly { code: string; name: string }[] = [];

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
