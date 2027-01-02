import { StyleSheet } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { Words } from '@/components/kit/Parts';
import { MovementList } from '@/components/MovementList';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useProduct } from '@/hooks/use-products';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop, useShopScope } from '@/hooks/use-shop-scope';
import { ALL_SHOPS } from '@/lib/context-line';
import { ID, readAddress } from '@/lib/kit/address';
import { EVERY_SHOP } from '@/lib/working-shop';

/** Every movement of stock, of one product (`?productId=`) or of all, in one shop (`?shopId=`) or in all of them. */
export default function StockMovementsScreen() {
  const { productId } = readAddress(useLocalSearchParams(), { productId: ID });
  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>{productId ? <OfProduct id={productId} /> : <InShops />}</Screen>
    </PermissionGate>
  );
}

/** The shops to choose from are those that keep it, once that is known. */
function OfProduct({ id }: { id: string }) {
  const { data: product } = useProduct(id);
  const keptIn = product?.plants?.map(({ shopId }) => shopId);
  return (
    <InShops productId={id} keptIn={keptIn}>
      {product?.description}
    </InShops>
  );
}

/** `children`: whose movements they are. */
function InShops({ productId, keptIn, children }: { productId?: string; keptIn?: readonly string[]; children?: string }) {
  const { shops, shopId: workingShop } = useShopScope();
  // An older server answers for one shop and does not say so, when it is asked for those of a product in every shop.
  const knowsEvery = useServerCan('document-search') || !productId;
  const { asked, change } = useListAddress({ shopId: ID }, ['shopId']);
  const shown = useListShop(true, asked.shopId).shopId;
  const shopId = shown || (knowsEvery ? '' : workingShop);
  const offered = keptIn ? shops.filter((shop) => shop.id === shopId || keptIn.includes(shop.id)) : shops;
  return (
    <MovementList productId={productId} shopId={shopId}>
      {children ? <Words tone="strong">{children}</Words> : null}
      {offered.length > 1 ? (
        <FilterChips options={[...(knowsEvery ? [{ value: EVERY_SHOP, label: ALL_SHOPS }] : []), ...offered.map(({ id, shopName }) => ({ value: id, label: shopName }))]} value={shopId || EVERY_SHOP} onChange={(picked) => change({ shopId: picked })} keepsChosenInView />
      ) : null}
    </MovementList>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
