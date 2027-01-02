import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { Item, Section, Statuses, Words } from '@/components/kit/Parts';
import { Button, Muted } from '@/components/ui';
import type { Product } from '@/hooks/use-products';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useStockLedger } from '@/hooks/use-stock-ledger';
import { describeError } from '@/lib/errors';
import { formatDate, humanizeCode } from '@/lib/format';
import { movedText } from '@/lib/stock-movements';
import { EVERY_SHOP } from '@/lib/working-shop';

const MOST = 10;

/** The latest movements of a product, in every shop or in one of those that keep it. For who may see reports. */
export function ProductMovements({ product: { id, plants = [] } }: { product: Product }) {
  const { shops, shopId: workingShop, listShopId } = useShopScope();
  const keptIn = shops.filter((shop) => plants.some((plant) => plant.shopId === shop.id));
  // Until one is picked here: that of the lists.
  const [picked, setPicked] = useState<string | null>(null);
  const wanted = picked ?? listShopId;
  const shopId = keptIn.some((shop) => shop.id === wanted) ? wanted : '';
  const query = useStockLedger({ productId: id, shopId: shopId || undefined });
  const rows = query.data ?? [];
  // An older server looks at the home shop alone and does not say so. Its rows name no shop, and without rows only its age tells.
  const isNewer = useServerCan('document-search');
  const namesShops = rows.length > 0 ? rows[0].shopName !== undefined : isNewer;
  const home = shops.find((shop) => shop.id === workingShop)?.shopName;
  const latest = rows.slice(-MOST).reverse();
  return (
    <Section title={namesShops || !home || shops.length < 2 ? 'Recent movements' : `Movements in ${home}`}>
      {namesShops && keptIn.length > 1 ? <FilterChips options={[{ value: '', label: 'All shops' }, ...keptIn.map((shop) => ({ value: shop.id, label: shop.shopName }))]} value={shopId} onChange={setPicked} /> : null}
      {query.data === undefined ? <Muted>{query.isError ? `Could not load the movements. ${describeError(query.error).message}` : 'Loading…'}</Muted> : rows.length === 0 ? <Muted>No movements in the last 30 days.</Muted> : null}
      {latest.map(({ id: movementId, transactionDate, transactionType, referenceNumber, inQty, outQty, balanceQty, shopName }, index) => (
        <Item key={movementId} first={index === 0}>
          <Words tone="strong">{`${formatDate(transactionDate)} · ${humanizeCode(transactionType)}`}</Words>
          <Statuses statuses={[{ label: movedText({ inQty, outQty }), tone: inQty > 0 ? 'success' : 'danger' }]} />
          <Words tone="muted">{[referenceNumber, shopId || shops.length < 2 ? null : shopName, `Balance ${balanceQty}`].filter(Boolean).join(' · ')}</Words>
        </Item>
      ))}
      <Button label="All movements" variant="secondary" size="sm" onPress={() => router.push(`/stock-movements?productId=${id}&shopId=${shopId || EVERY_SHOP}` as Href)} />
    </Section>
  );
}
