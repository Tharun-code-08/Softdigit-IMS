import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { quoteRequestList, quoteRequestOne, supplierQuoteList } from '@/contracts/quote-request';
import { useInFront } from '@/hooks/use-in-front';
import { fetchProductFacts } from '@/hooks/use-product-facts';
import { productKeys, type Product } from '@/hooks/use-products';
import { useServerCan } from '@/hooks/use-server-can';
import { answerOf, checked } from '@/lib/answer-check';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { hasPermission } from '@/lib/permissions';
import { queryClient } from '@/lib/query-client';
import { quoteRequestKeys } from '@/lib/query-keys';
import { toQuoteRequest, toSupplierQuote, type QuoteRequest, type SupplierQuote } from '@/lib/supplier-quotes';
import { useAuthStore } from '@/store/authStore';

/** Whether the server shows the quotes of the suppliers to this person: an older one only to whoever has the right to see quotes. */
export function useSeesQuotes(): boolean {
  const user = useAuthStore((s) => s.user);
  const forRequests = useServerCan('supplier-quotes');
  return hasPermission(user, 'quote:read') || (forRequests && hasPermission(user, 'rfq:read'));
}

/** The newest 200 quote requests. The server sends them as a whole. */
export function useQuoteRequests(enabled: boolean) {
  return useQuery({
    queryKey: quoteRequestKeys.list(),
    queryFn: async (): Promise<QuoteRequest[]> => {
      const { data } = await api.get('/rfqs');
      checked(quoteRequestList, data);
      return unwrapData<unknown[]>(data).map(toQuoteRequest);
    },
    enabled,
    staleTime: QUERY_STALE_TIME.lists,
    subscribed: useInFront(quoteRequestKeys.list()),
  });
}

/** One quote request as it is now. */
export const readQuoteRequest = async (id: string): Promise<QuoteRequest> => toQuoteRequest(answerOf(quoteRequestOne, (await api.get(`/rfqs/${id}`)).data));
/** What the suppliers have answered to it. Without the request the server would send every quote of the company. */
export async function readSupplierQuotes(requestId: string): Promise<SupplierQuote[]> {
  const { data } = await api.get('/quotations', { params: { rfq_id: requestId } });
  checked(supplierQuoteList, data);
  return unwrapData<unknown[]>(data).map(toSupplierQuote);
}

/** `isAnew`: read again when the page opens, such as for an order that is made from it. */
export function useQuoteRequest(id: string, { isAnew = false }: { isAnew?: boolean } = {}) {
  const queryKey = quoteRequestKeys.detail(id);
  return useQuery({ queryKey, queryFn: () => readQuoteRequest(id), enabled: id !== '', subscribed: useInFront(queryKey) || isAnew, ...(isAnew ? { refetchOnMount: 'always' as const } : {}) });
}
export function useSupplierQuotes(requestId: string, { isAnew = false }: { isAnew?: boolean } = {}) {
  const queryKey = quoteRequestKeys.quotes(requestId);
  const seesQuotes = useSeesQuotes();
  return useQuery({ queryKey, queryFn: () => readSupplierQuotes(requestId), enabled: requestId !== '' && seesQuotes, subscribed: useInFront(queryKey) || isAnew, ...(isAnew ? { refetchOnMount: 'always' as const } : {}) });
}
const REFUSED: ReadonlySet<number | undefined> = new Set([403, 404]);
/** Without those that the server refuses. One that only could not be read now has all of them asked for again: the order would else go out without it. */
async function readProductsOf(ids: readonly string[]): Promise<ReadonlyMap<string, Product>> {
  const read = await fetchProductFacts(ids);
  const isOpen = (id: string) => !read.has(id) && !REFUSED.has(describeError(queryClient.getQueryState(productKeys.detail(id))?.error).status);
  if (ids.some(isOpen)) throw new Error('Not every product could be read.');
  return read;
}
/** The products of a quote, for their GST: read once, as the form that is filled in with them stays as it is. */
export function useQuotedProducts(ids: readonly string[]) {
  const queryKey = quoteRequestKeys.products(ids);
  return useQuery({ queryKey, queryFn: () => readProductsOf(ids), enabled: ids.length > 0, staleTime: 5 * 60_000, subscribed: useInFront(queryKey) });
}
