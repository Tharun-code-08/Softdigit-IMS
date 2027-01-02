import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { ErrorState } from '@/components/ErrorState';
import { Fold } from '@/components/kit/Fold';
import { Buttons, Item, NotUpToDate, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { ListSkeleton } from '@/components/ListSkeleton';
import { PermissionGate } from '@/components/PermissionGate';
import { Button } from '@/components/ui';
import { useCanMake } from '@/hooks/use-apps';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useQuoteRequest, useSeesQuotes, useSupplierQuotes } from '@/hooks/use-supplier-quotes';
import { websiteOnly } from '@/lib/company-fields';
import { describeError } from '@/lib/errors';
import { formatCurrency, formatDate } from '@/lib/format';
import type { Status } from '@/lib/kit/status';
import { isWhole, leftFrom, lowestLines, lowestQuotes, notAnswered, requestStatus, sentQuotes, totalOf, whyNotOrdered, type QuoteRequest, type SupplierQuote } from '@/lib/supplier-quotes';

const LOWEST: Status = { label: 'Lowest price', tone: 'success' };

/** What the suppliers have answered to one quote request, beside each other, with the cheapest marked. One of them is picked, and a normal order is made from it. */
export default function QuoteRequestScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { shops } = useShopScope();
  const query = useQuoteRequest(id);
  const quotes = useSupplierQuotes(id);
  const canMake = useCanMake('purchase-orders');
  const elsewhere = websiteOnly(useCompanyFields('purchase-orders'), 'purchase-orders', { hasQuote: true });
  const request = query.data;
  const over = request ? whyNotOrdered(request) : null;
  return (
    <PermissionGate permission="rfq:read">
      <RecordPage
        query={query}
        about="this quote request"
        head={(now) => ({ title: now.number, statuses: [requestStatus(now)], who: now.title })}
        instead={canMake ? (over ?? elsewhere) : null}
        onPull={quotes.refetch}
      >
        {(now) => (
          <>
            <Section>
              {shops.length > 1 ? <DetailField label="Shop" value={now.shopName} /> : null}
              {now.deadline ? <DetailField label="Answers until" value={formatDate(now.deadline)} /> : null}
              <DetailField label="Asked" value={now.suppliers.map(({ name }) => name).join(', ') || 'Nobody yet'} />
            </Section>
            <Section title={`Products (${now.items.length})`}>
              {now.items.map(({ id: itemId, name, quantity, uom }, index) => {
                const left = now.left.get(itemId) ?? 0;
                return (
                  <Item key={itemId} first={index === 0}>
                    <Words tone="strong">{name}</Words>
                    <Words tone="muted">{`${quantity} ${uom}${left < quantity ? ` · ${left === 0 ? 'all ordered' : `${left} left to order`}` : ''}`}</Words>
                  </Item>
                );
              })}
            </Section>
            <Quotes request={now} query={quotes} canOrder={canMake && over === null && elsewhere === null} />
          </>
        )}
      </RecordPage>
    </PermissionGate>
  );
}

function Quotes({ request, query, canOrder }: { request: QuoteRequest; query: ReturnType<typeof useSupplierQuotes>; canOrder: boolean }) {
  const seesQuotes = useSeesQuotes();
  if (!seesQuotes) return <Section title="Quotes"><Words tone="muted">Your role can’t see the quotes of the suppliers.</Words></Section>;
  if (!query.data) return query.isError ? <ErrorState message={`Could not load the quotes. ${describeError(query.error).message}`} onRetry={() => void query.refetch()} /> : <ListSkeleton />;
  const quotes = sentQuotes(query.data);
  const lowest = lowestQuotes(request, quotes);
  const lowestIn = lowestLines(request, quotes);
  const waiting = notAnswered(request, quotes);
  return (
    <>
      <NotUpToDate query={query} />
      <Section title={`Quotes (${quotes.length} of ${Math.max(request.suppliers.length, quotes.length)})`}>
        <Words tone="muted">{quotes.length === 0 ? 'Nobody has answered yet.' : 'Prices are as the supplier wrote them. GST is added on the order.'}</Words>
        {waiting.length > 0 && quotes.length > 0 ? <Words tone="muted">{`No answer yet: ${waiting.join(', ')}`}</Words> : null}
      </Section>
      {quotes.map((quote) => <Quote key={quote.id} quote={quote} request={request} isLowest={lowest.has(quote.id)} lowestIn={lowestIn} canOrder={canOrder && leftFrom(quote, request).size > 0} />)}
    </>
  );
}

function Quote({ quote, request, isLowest, lowestIn, canOrder }: { quote: SupplierQuote; request: QuoteRequest; isLowest: boolean; lowestIn: ReadonlySet<string>; canOrder: boolean }) {
  const { id, supplierName, days, lines } = quote;
  const many = request.items.length;
  const quoted = request.items.filter((item) => lines.some(({ rfqItemId, price }) => rfqItemId === item.id && price > 0)).length;
  const summary = [
    formatCurrency(totalOf(quote)),
    days === null ? null : `in ${days} day${days === 1 ? '' : 's'}`,
    isWhole(quote, request) ? (many === 1 ? 'the product' : `all ${many} products`) : quoted < many ? `${quoted} of ${many} products` : 'other quantities or units',
  ].filter(Boolean).join(' · ');
  return (
    <>
      <Fold title={supplierName} summary={summary} statuses={isLowest ? [LOWEST] : []} opens={isLowest}>
        {lines.map((line, index) => (
          <Item key={line.id} first={index === 0}>
            <Words tone="strong">{line.name}</Words>
            <Words tone="muted">{[`${line.quantity} ${line.uom} × ${formatCurrency(line.price)}`, lowestIn.has(line.id) ? 'lowest' : null].filter(Boolean).join(' · ')}</Words>
          </Item>
        ))}
      </Fold>
      {canOrder ? (
        <Buttons>
          <Button label={`Order from ${supplierName}`} icon="document-text-outline" variant={isLowest ? 'primary' : 'secondary'} size="sm" fullWidth={false} onPress={() => router.navigate(`/purchase-orders/from-quote?requestId=${request.id}&quoteId=${id}` as Href)} />
        </Buttons>
      ) : null}
    </>
  );
}
