import { DetailField } from '@/components/DetailField';
import { Item, Section, Statuses, Words } from '@/components/kit/Parts';
import { useStockOf } from '@/hooks/use-low-stock';
import { resolveProductStock, type Product } from '@/hooks/use-products';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useShops } from '@/hooks/use-shops';
import { comingText } from '@/lib/low-stock';
import { shopStock, shopStockText } from '@/lib/product-stock';

/** What there is of a product, shop by shop, with the levels of each and what is on its way. Above them that of the shop that somebody works in, or of all together. */
export function ProductStock({ product }: { product: Product }) {
  const { shops, listShopId } = useShopScope();
  // Old stock can lie in a shop that this person may not act in any more.
  const { data: all = [] } = useShops();
  const nameOf = (shopId: string) => [...shops, ...all].find((shop) => shop.id === shopId)?.shopName;
  const inShops = shopStock(product);
  const { rows = [] } = useStockOf(product.id);
  const comingTo = (shopId: string) => rows.filter((row) => row.shopId === shopId).map(comingText).join('');
  const isOneShop = inShops.length === 1 && shops.length < 2;
  const inList = listShopId ? nameOf(listShopId) : undefined;
  return (
    <Section title={inList ? `Stock in ${inList}` : 'Stock'}>
      <Words tone="strong">{`${resolveProductStock(product, listShopId || undefined)} ${product.uom}${!inList && inShops.length > 1 ? ' in all shops' : ''}`}</Words>
      {inShops.map((shop, index) => (
        <Item key={shop.shopId} first={index === 0 && isOneShop}>
          {isOneShop ? null : <DetailField label={nameOf(shop.shopId) ?? 'Another shop'} value={`${shop.stock} ${product.uom}`} />}
          {shopStockText(shop) ? <Words tone="muted">{shopStockText(shop)}</Words> : null}
          {comingTo(shop.shopId) ? <Words tone="muted">{comingTo(shop.shopId)}</Words> : null}
          {shop.isKept ? null : <Statuses statuses={[{ label: 'Not kept here any more', tone: 'default' }]} />}
        </Item>
      ))}
    </Section>
  );
}
