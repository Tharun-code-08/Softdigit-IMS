import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

export type Currency = { code: string; name: string; decimals: number };
export type ExchangeRate = { id: string; currency: string; rateDate: string; rate: string; source: 'MANUAL' | 'IMPORT'; createdAt: string };
export type ExchangeRates = {
  baseCurrency: string;
  staleRateDays: number;
  allowStaleRates: boolean;
  asOf: string;
  latest: { currency: string; rateDate: string; rate: string; ageDays: number; stale: boolean }[];
  rows: ExchangeRate[];
};
export type RateInput = { currency: string; rateDate: string; rate: number };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useCurrencies(enabled = true) {
  return useQuery({ queryKey: [...accountingKeys.all, 'currencies'], queryFn: async () => unwrap<Currency[]>(await api.get('/accounting/currencies')), staleTime: 60 * 60 * 1000, enabled, retry: false });
}

export function useExchangeRates(currency?: string, enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'exchange-rates', tenant, currency ?? 'all'],
    queryFn: async () => unwrap<ExchangeRates>(await api.get('/accounting/exchange-rates', { params: currency ? { currency } : {} })),
    enabled,
    retry: false,
  });
}

function useRateMutation<I, O>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useEnterRate = () => useRateMutation(async (input: RateInput) => unwrap<ExchangeRate>(await api.post('/accounting/exchange-rates', input)));
export const useBulkRates = () => useRateMutation(async (rates: RateInput[]) => unwrap<{ saved: number }>(await api.post('/accounting/exchange-rates/bulk', { rates })));
export const useDeleteRate = () => useRateMutation(async ({ id }: { id: string }) => unwrap<{ deleted: boolean }>(await api.delete(`/accounting/exchange-rates/${id}`)), ({ id }) => removeIn(accountingKeys.all, id));

/**
 * Reads pasted rates, one per line: currency, date and rate separated by commas, tabs or spaces
 * ("USD, 2026-11-15, 83.25" or "USD 15/11/2026 83.25"). Dates may be YYYY-MM-DD or DD/MM/YYYY.
 */
export function parseRateLines(text: string): { rates: RateInput[]; problems: string[] } {
  const rates: RateInput[] = [];
  const problems: string[] = [];
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .forEach((line, i) => {
      if (!line) return;
      const [currency, date, rate, ...extra] = line.split(/[\s,;\t]+/).filter(Boolean);
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date : /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date ?? '')?.slice(1).reverse().map((p) => p.padStart(2, '0')).join('-');
      const value = Number(rate);
      if (!/^[A-Za-z]{3}$/.test(currency ?? '') || !iso || !(value > 0) || extra.length) {
        problems.push(`Line ${i + 1}: expected "CURRENCY DATE RATE", got "${line}"`);
        return;
      }
      rates.push({ currency: currency.toUpperCase(), rateDate: iso, rate: value });
    });
  return { rates, problems };
}
