import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorMessage } from '@/lib/api-error';

export type ChangeMode = 'now' | 'at_renewal';

/** What the server says an order costs and buys (POST /billing/quote). Every amount is in paise. */
export type OrderQuote = {
  plan: 'TRIAL' | 'PRO' | 'PLUS';
  billingCycle: 'MONTHLY' | 'YEARLY';
  /** The plan's price before any promotion. */
  listPaise: number;
  /** Taken off by a coupon or the renewal discount. */
  discountPaise: number;
  /** The unused part of the earlier plan, taken off an upgrade. */
  creditPaise: number;
  /** The price before GST: list less discount and credit. */
  netPaise: number;
  taxPaise: number;
  gstPercent: number;
  /** What the buyer pays. */
  totalPaise: number;
  /** Free months added to the period. */
  bonusMonths: number;
  /** legacy (today's rules), now (starts at once) or at_renewal (starts when the current period ends). */
  changeMode: 'legacy' | 'now' | 'at_renewal';
  pricingVersion: string;
  promotion: 'coupon' | 'renewal_discount' | null;
  couponCode: string | null;
};

export type QuoteRequest = {
  plan: 'pro' | 'plus';
  billing: 'yearly';
  couponCode?: string;
  changeMode?: ChangeMode;
};

/** The request exactly as it is sent, so the quote and the order are made from the same thing. */
export const quoteBody = (request: QuoteRequest) => ({
  plan: request.plan,
  billing: request.billing,
  ...(request.couponCode ? { couponCode: request.couponCode } : {}),
  ...(request.changeMode ? { changeMode: request.changeMode } : {}),
});

/**
 * The server's quote for an order (`endpoint` is '/welcome/quote' at sign-up). The page never works prices out itself: a refusal (a coupon that cannot be
 * combined with the renewal discount, a lower plan the workspace has outgrown, a change already scheduled) comes back as
 * a readable message, which `error` holds.
 */
export function useOrderQuote(request: QuoteRequest | null, endpoint = '/billing/quote') {
  const query = useQuery({
    queryKey: ['billing', 'quote', endpoint, request?.plan, request?.billing, request?.couponCode ?? '', request?.changeMode ?? ''],
    enabled: request !== null,
    retry: false,
    staleTime: 0,
    gcTime: 60_000,
    queryFn: async () => apiData<OrderQuote>(await api.post(endpoint, quoteBody(request as QuoteRequest))),
  });
  return {
    quote: query.data ?? null,
    loading: query.isFetching,
    error: query.error ? getApiErrorMessage(query.error, 'Could not price this order. Try again.') : '',
    refetch: query.refetch,
  };
}
