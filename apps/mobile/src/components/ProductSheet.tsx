import { router, type Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { DetailField } from '@/components/DetailField';
import { NotUpToDate } from '@/components/kit/Parts';
import { Sheet, SheetText } from '@/components/kit/Sheet';
import { ProductStock } from '@/components/ProductStock';
import { Button } from '@/components/ui';
import { useLinkFilter } from '@/hooks/use-apps';
import type { ScannedProduct } from '@/hooks/use-barcodes';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useProduct } from '@/hooks/use-products';
import { useListShop } from '@/hooks/use-shop-scope';
import type { PhoneLink } from '@/lib/apps/manifest';
import { describeError } from '@/lib/errors';
import { formatCurrency } from '@/lib/format';
import { INVENTORY_JOBS } from '@/lib/home-jobs';
import { knownStock, knowsStock } from '@/lib/product-record';
import { queryClient } from '@/lib/query-client';
import { isNetworkError, savedProducts } from '@/lib/saved-products';
import { PRODUCTS } from '@/lib/search-kinds';
import { spacing } from '@/theme';

/** What else can be done once it is found, as the buttons of Home have it: each only for who may, and none while the plan is over. */
const JOBS: readonly { id: string; label: string }[] = [{ id: 'pos', label: 'New sale' }, { id: 'goods-receipts', label: 'Receive' }];
const PRINT: PhoneLink = { ...PRODUCTS, id: 'print-label', module: 'barcode-print' };

/** What was scanned from anywhere: its price, and what there is of it in each shop. Without a signal it is what the phone has of it. */
export function ProductSheet({ product: { id, productCode, description, sellingPrice, isActive }, onClose }: { product: ScannedProduct; onClose: () => void }) {
  const isReadOnly = useReadOnlyPlan();
  const isVisible = useLinkFilter();
  const query = useProduct(id);
  const { shopId, shown } = useListShop();
  // Only without an answer: what the server has refused is not there any more, or not for them.
  const saved = query.data || !isNetworkError(query.error) ? undefined : savedProducts(queryClient, shopId).find((one) => one.id === id);
  const product = query.data ?? saved;
  // The list of one shop, which is what the phone has then, says nothing about the others: only that one is named.
  const inShops = query.data ?? (shopId ? undefined : saved);
  const savedStock = saved && shopId && !saved.isTemplate ? knownStock(saved, shopId) : null;
  const jobs = isReadOnly ? [] : JOBS.flatMap(({ id: job, label }) => INVENTORY_JOBS.filter((link) => link.id === job && isVisible(link)).map(({ route }) => ({ label, route })));
  const go = (route: Href) => {
    onClose();
    router.push(route);
  };
  return (
    <Sheet
      title={product?.description ?? description}
      subtitle={productCode}
      onClose={onClose}
      footer={
        <>
          <Button label="Close" variant="ghost" fullWidth={false} onPress={onClose} />
          <Button label="Open" fullWidth={false} accessibilityLabel={`Open ${description}`} onPress={() => go(`/products/${id}` as Href)} />
        </>
      }
    >
      <DetailField label="Selling price" value={formatCurrency(product?.sellingPrice ?? sellingPrice)} />
      {product?.mrp ? <DetailField label="MRP" value={formatCurrency(product.mrp)} /> : null}
      {query.data ? <NotUpToDate query={query} /> : null}
      {!product ? <SheetText>{query.isError ? `Could not load its stock. ${describeError(query.error).message}` : 'Loading its stock…'}</SheetText> : null}
      {(product?.isActive ?? isActive) ? null : <SheetText tone="warning">This product is switched off.</SheetText>}
      {saved ? <SheetText tone="warning">The server did not answer. This is what was on the phone, and it can be old.</SheetText> : null}
      {saved && savedStock !== null ? <DetailField label={`Stock in ${shown ?? 'this shop'}`} value={`${savedStock} ${saved.uom}`} /> : null}
      {inShops && !inShops.isTemplate && knowsStock(inShops) ? <ProductStock product={inShops} /> : null}
      {product?.isTemplate ? <SheetText>It comes in sizes or colours. Open it to see them.</SheetText> : null}
      <View style={styles.jobs}>
        {jobs.map(({ label, route }) => <Button key={label} label={label} variant="secondary" size="sm" fullWidth={false} onPress={() => go(route)} />)}
        {isVisible(PRINT) ? <Button label="Print label" icon="pricetag-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => go(`/barcode-print?productId=${id}` as Href)} /> : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({ jobs: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm } });
