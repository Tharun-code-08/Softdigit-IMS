import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/api/client';
import { useModuleUsable } from '@/hooks/use-module-config';
import { apiData } from '@/lib/api-data';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import type { PricedLine } from './use-pricing';

/** Where a document is priced: its customer, shop and date (B2.1c-2). */
export type PricingContext = { customerId?: string; shopId?: string; date?: string; /** B4a: a till's price list. */ priceListId?: string };

/**
 * The suggested rate for each line (by key) from `/pricing/resolve`, asked again a moment after the
 * lines, customer, shop or date change. Empty while the pricing module is off.
 */
export function useSuggestedPrices(ctx: PricingContext | undefined, lines: { key: string; productId: string; quantity: number; entryUom?: string; factor?: number }[]) {
  const usable = useModuleUsable()('pricing');
  const user = useAuthStore((s) => s.user);
  const enabled = Boolean(ctx) && usable && lines.length > 0;
  const request = useMemo(() => JSON.stringify({ ...ctx, lines }), [ctx, lines]);
  const [settled, setSettled] = useState(request);
  useEffect(() => {
    const t = setTimeout(() => setSettled(request), 250);
    return () => clearTimeout(t);
  }, [request]);
  const query = useQuery({
    queryKey: ['pricing', 'resolve', user?.companyId ?? 'anon', settled],
    queryFn: async () => {
      const body = JSON.parse(settled) as PricingContext & { lines: typeof lines };
      const res = await api.post('/pricing/resolve', { customerId: body.customerId || undefined, shopId: body.shopId || undefined, date: body.date || undefined, priceListId: body.priceListId || undefined, lines: body.lines });
      return apiData<{ date: string; lines: PricedLine[] }>(res).lines;
    },
    enabled: enabled && settled === request,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const suggestions = useMemo(() => new Map((enabled ? (query.data ?? []) : []).map((l) => [l.key, l])), [enabled, query.data]);
  const active = Boolean(ctx) && usable;
  const canOverride = hasPermission(user, 'pricing:override');
  return useMemo<SuggestedPrices>(() => ({ active, suggestions, canOverride }), [active, suggestions, canOverride]);
}

export type SuggestedPrices = {
  /** Pricing applies to this document (the module is on). */
  active: boolean;
  suggestions: ReadonlyMap<string, PricedLine>;
  /** Whether this person may change a suggested rate (pricing:override). */
  canOverride: boolean;
};

export const NO_SUGGESTIONS: SuggestedPrices = { active: false, suggestions: new Map(), canOverride: false };

/**
 * `useSuggestedPrices` as a component, for editors that are also used where nothing is priced
 * (credit notes): mounted only with a pricing context, so those never touch the query client.
 */
export function SuggestedPricesFeed({ ctx, lines, onChange }: { ctx: PricingContext; lines: { key: string; productId: string; quantity: number; entryUom?: string; factor?: number }[]; onChange: (value: SuggestedPrices) => void }) {
  const value = useSuggestedPrices(ctx, lines);
  useEffect(() => onChange(value), [value, onChange]);
  return null;
}
