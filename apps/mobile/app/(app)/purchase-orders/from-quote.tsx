import { useMemo } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ReadGate } from '@/components/forms/EditGate';
import { NewPurchaseOrder, type QuotedOrder } from '@/components/forms/NewPurchaseOrder';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import type { Product } from '@/hooks/use-products';
import { readQuoteRequest, useQuotedProducts, useQuoteRequest, useSupplierQuotes } from '@/hooks/use-supplier-quotes';
import { rereadRecord } from '@/lib/kit/reread';
import { quoteRequestKeys } from '@/lib/query-keys';
import { leftFrom, quotedLines, sentQuotes, whyNotOrdered, type QuoteRequest, type SupplierQuote } from '@/lib/supplier-quotes';

/** A new purchase order, filled in from the quote of a supplier: at their prices, and for what is still to order of the request. */
export default function OrderFromQuoteScreen() {
  const { requestId = '', quoteId = '' } = useLocalSearchParams<{ requestId?: string; quoteId?: string }>();
  const request = useQuoteRequest(requestId, { isAnew: true });
  const quotes = useSupplierQuotes(requestId, { isAnew: true });
  return (
    <PermissionGate permission="rfq:read">
      <ReadGate query={request} about="this quote request">
        {(now) => (
          <ReadGate query={quotes} about="the quotes">
            {(all) => <WithProducts request={now} quote={sentQuotes(all).find(({ id }) => id === quoteId)} />}
          </ReadGate>
        )}
      </ReadGate>
    </PermissionGate>
  );
}

/** The GST of each line is that of its product, so these are read before the form is there. */
function WithProducts({ request, quote }: { request: QuoteRequest; quote: SupplierQuote | undefined }) {
  const ids = quote?.lines.flatMap(({ productId }) => productId ?? []) ?? [];
  const products = useQuotedProducts(ids);
  if (!quote) return <Screen><ErrorState message="Could not find this quote. It may have been taken back." /></Screen>;
  if (ids.length > 0 && !products.data) return <Screen>{products.isError ? <ErrorState message="Could not load the products of this quote." onRetry={() => void products.refetch()} /> : <DetailSkeleton />}</Screen>;
  return <FromQuote request={request} quote={quote} products={products.data ?? NO_PRODUCTS} />;
}
const NO_PRODUCTS: ReadonlyMap<string, Product> = new Map();

function FromQuote({ request, quote, products }: { request: QuoteRequest; quote: SupplierQuote; products: ReadonlyMap<string, Product> }) {
  const queryClient = useQueryClient();
  const order = useMemo((): QuotedOrder => {
    const { lines, leftOut } = quotedLines(quote, request, products);
    return {
      quoteId: quote.id,
      starts: { shopId: request.shopId, supplier: { id: quote.supplierId, supplierName: quote.supplierName }, rfqId: request.id, lines },
      left: leftFrom(quote, request),
      title: `From ${request.number}, quote of ${quote.supplierName}`,
      notes: ['The prices are those of the quote, and GST is added. Items can be taken out, and quantities lowered.', ...leftOut],
      over: whyNotOrdered(request),
      notHere: lines.length === 0 ? ['Nothing of this quote can be ordered here.', ...leftOut].join(' ') : null,
      reread: async () => {
        const now = await rereadRecord(queryClient, quoteRequestKeys.detail(request.id), () => readQuoteRequest(request.id));
        return now ? leftFrom(quote, now) : new Map<string, number>();
      },
    };
  }, [quote, request, products, queryClient]);
  return <NewPurchaseOrder quote={order} />;
}
