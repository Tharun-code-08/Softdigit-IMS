import { router, type Href } from 'expo-router';
import { OpenCard } from '@/components/kit/OpenCard';
import type { StockTransfer } from '@/hooks/use-stock-transfers';
import { formatDate } from '@/lib/format';
import { documentStatus } from '@/lib/kit/document-status';

/** A stock transfer in a list: from where to where. */
export function TransferCard({ transfer: { id, transferNumber, transferDate, status, fromShop, toShop, itemCount } }: { transfer: StockTransfer }) {
  const way = `${fromShop?.shopName ?? 'Another shop'} to ${toShop?.shopName ?? 'another shop'}`;
  return (
    <OpenCard
      title={`${transferNumber} · ${way}`}
      about={[formatDate(transferDate), itemCount === undefined ? null : `${itemCount} item${itemCount === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
      statuses={[documentStatus('stock-transfer', status)]}
      hint="Opens the transfer"
      onPress={() => router.push(`/stock-transfers/${id}` as Href)}
    />
  );
}
