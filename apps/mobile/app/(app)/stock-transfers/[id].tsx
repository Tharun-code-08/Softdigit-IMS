import { useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { AuditInfo } from '@/components/AuditInfo';
import { DetailField } from '@/components/DetailField';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { useActions } from '@/hooks/use-actions';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useStep } from '@/hooks/use-step';
import { moveStockTransfer, readStockTransfer, transferKeys, useRefreshStockTransfers, useStockTransfer, type StockTransfer } from '@/hooks/use-stock-transfers';
import { formatDate, instantText } from '@/lib/format';
import { isOffered, withoutAction } from '@/lib/kit/actions';
import { STOCK_TRANSFER_ACTIONS } from '@/lib/kit/actions/stock-transfer';
import { documentStatus } from '@/lib/kit/document-status';
import { rereadRecord } from '@/lib/kit/reread';

type Place = { code: string; name: string } | null | undefined;
const placeName = (shop: { shopName: string } | null | undefined, place: Place) => [shop?.shopName, place ? place.name || place.code : null].filter(Boolean).join(' · ');

/** One stock transfer, which is posted once. */
export default function StockTransferScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const query = useStockTransfer(id);
  const transfer = query.data;
  const { shops } = useShopScope();
  const refreshTransfers = useRefreshStockTransfers();
  const step = useStep<StockTransfer>({ record: transfer, reread: () => rereadRecord(queryClient, transferKeys.detail(id), () => readStockTransfer(id)), onChanged: refreshTransfers });
  const can = useActions(STOCK_TRANSFER_ACTIONS, transfer);
  // Posting takes stock out of one shop and into the other, so the server wants both to be open to the person.
  const isOfBoth = !transfer || shops.length === 0 || [transfer.fromShopId, transfer.toShopId].every((shopId) => shops.some((shop) => shop.id === shopId));

  return (
    <PermissionGate permission="stock_transfer:read">
      <RecordPage
        query={query}
        about="this transfer"
        record={{ kind: 'stock-transfer', id }}
        head={({ transferNumber, status, fromShop, toShop }) => ({ title: transferNumber, statuses: [documentStatus('stock-transfer', status)], who: fromShop && toShop ? `${fromShop.shopName} → ${toShop.shopName}` : null })}
        actions={isOfBoth ? can : withoutAction(can, 'post')}
        onAction={({ id: action, step: rules }, now) => {
          if (rules) void step.take(now, { id: action, rules, send: (headers) => moveStockTransfer(now.id, headers) });
        }}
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
            <Section title={`Lines (${items.length})`}>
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
