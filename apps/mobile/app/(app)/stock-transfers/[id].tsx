import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AuditInfo } from '@/components/AuditInfo';
import { DetailField } from '@/components/DetailField';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useStep } from '@/hooks/use-step';
import { deleteStockTransfer, moveStockTransfer, readStockTransfer, transferKeys, useRefreshStockTransfers, useStockTransfer, type StockTransfer } from '@/hooks/use-stock-transfers';
import { formatDate, instantText } from '@/lib/format';
import { isOffered, withoutAction, type OfferedAction } from '@/lib/kit/actions';
import { STOCK_TRANSFER_ACTIONS, type StockTransferAction } from '@/lib/kit/actions/stock-transfer';
import { documentStatus } from '@/lib/kit/document-status';
import { rereadRecord } from '@/lib/kit/reread';

type Place = { code: string; name: string } | null | undefined;
const placeName = (shop: { shopName: string } | null | undefined, place: Place) => [shop?.shopName, place ? place.name || place.code : null].filter(Boolean).join(' · ');

/** One stock transfer, which is posted once. Until then it can be deleted, and not changed. */
export default function StockTransferScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const query = useStockTransfer(id);
  const transfer = query.data;
  const { shops } = useShopScope();
  const refreshTransfers = useRefreshStockTransfers();
  const step = useStep<StockTransfer>({ record: transfer, reread: () => rereadRecord(queryClient, transferKeys.detail(id), () => readStockTransfer(id)), onChanged: refreshTransfers });
  const can = useActions(STOCK_TRANSFER_ACTIONS, transfer);
  // It is about the stock of both shops, so the server wants both to be open to the person, also to take a draft away.
  const isOfBoth = !transfer || shops.length === 0 || [transfer.fromShopId, transfer.toShopId].every((shopId) => shops.some((shop) => shop.id === shopId));

  function leave(_result: unknown, isHere: boolean) {
    if (!isHere) return;
    if (router.canGoBack()) router.back();
    else router.replace('/stock-transfers' as Href);
  }
  function onAction({ id: action, step: rules }: OfferedAction<StockTransfer, StockTransferAction>, now: StockTransfer) {
    if (!rules) return;
    if (action === 'delete') void step.take(now, { id: action, rules, send: (headers) => deleteStockTransfer(now.id, headers), onDone: leave });
    else void step.take(now, { id: action, rules, send: (headers) => moveStockTransfer(now.id, headers) });
  }

  return (
    <PermissionGate permission="stock_transfer:read">
      <RecordPage
        query={query}
        about="this transfer"
        record={{ kind: 'stock-transfer', id }}
        head={({ transferNumber, status, fromShop, toShop }) => ({ title: transferNumber, statuses: [documentStatus('stock-transfer', status)], who: fromShop && toShop ? `${fromShop.shopName} to ${toShop.shopName}` : null })}
        actions={isOfBoth ? can : withoutAction(withoutAction(can, 'post'), 'delete')}
        onAction={onAction}
        step={step}
        instead={!isOfBoth && isOffered(can, 'post') ? 'Somebody who may use both shops has to post it.' : null}
      >
        {({ fromShop, toShop, fromStorageLocation, toStorageLocation, transferDate, postedAt, notes, items, createdAt, updatedAt }) => (
          <>
            <Section>
              <DetailField label="From" value={placeName(fromShop, fromStorageLocation) || '—'} />
              <DetailField label="To" value={placeName(toShop, toStorageLocation) || '—'} />
              <DetailField label="Date" value={formatDate(transferDate)} />
              {postedAt ? <DetailField label="Posted" value={instantText(postedAt)} /> : null}
              {notes ? <DetailField label="Notes" value={notes} /> : null}
            </Section>
            <Section title={`Items (${items.length})`}>
              {items.map(({ id: lineId, product, quantity, uom, serialNumbers }, index) => (
                <Item key={lineId} first={index === 0}>
                  <Words tone="strong">{product?.description ?? 'Product'}</Words>
                  <Words tone="muted">{[product?.productCode, `${quantity} ${uom}`].filter(Boolean).join(' · ')}</Words>
                  {serialNumbers.length > 0 ? <Words tone="muted">{`Serial numbers: ${serialNumbers.join(', ')}`}</Words> : null}
                </Item>
              ))}
            </Section>
            <AuditInfo createdAt={createdAt} updatedAt={updatedAt} />
          </>
        )}
      </RecordPage>
    </PermissionGate>
  );
}
