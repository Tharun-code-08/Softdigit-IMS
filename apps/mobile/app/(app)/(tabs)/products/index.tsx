import { useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { AppBar } from '@/components/AppBar';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { Statuses } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductImage } from '@/components/ProductImage';
import { ProductSearch } from '@/components/ProductSearch';
import { Card, IconButton, Muted, Screen } from '@/components/ui';
import { useCanMake } from '@/hooks/use-apps';
import { useProductCategories } from '@/hooks/use-catalogue';
import { useListAddress } from '@/hooks/use-list-address';
import { resolveProductStock, useProductList, type Product } from '@/hooks/use-products';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatCurrency } from '@/lib/format';
import { hasPermission } from '@/lib/permissions';
import { knowsStock } from '@/lib/product-record';
import { productStatuses } from '@/lib/product-stock';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme';

const LEVELS = ['in_stock', 'low_stock', 'out_of_stock'] as const;
const SHOWN = [...LEVELS, 'switched_off'] as const;
const CHIPS = [
  { value: '', label: 'All' },
  { value: 'in_stock', label: 'In stock' },
  { value: 'low_stock', label: 'Low stock' },
  { value: 'out_of_stock', label: 'Out of stock' },
  { value: 'switched_off', label: 'Switched off' },
];
/** An older server answers "switched off" with the products in use. */
const OLDER_CHIPS = CHIPS.filter(({ value }) => value !== 'switched_off');

const open = (id: string) => router.push(`/products/${id}` as Href);

/** The tab "Products". Its search also finds a brand, and a barcode by how it begins. */
export default function ProductsScreen() {
  const user = useAuthStore((s) => s.user);
  const canAdd = useCanMake('products');
  const { shopId, listShopId } = useShopScope();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', show: SHOWN, category: 'search' });
  const chips = useServerCan('product-levels') ? CHIPS : OLDER_CHIPS;
  const list = useProductList({
    search: asked.search,
    shopId: listShopId || undefined,
    category: asked.category,
    isActive: asked.show !== 'switched_off',
    stockStatus: LEVELS.find((level) => level === asked.show),
  });
  const categories = useProductCategories(hasPermission(user, 'product:read')).data ?? [];

  // The same one each time, as the list can be long (components/PagedList).
  const drawRow = useCallback((product: Product) => <ProductRow product={product} shopId={listShopId || undefined} />, [listShopId]);
  const addNew = () => router.push('/products/new' as Href);
  const { total } = list;
  return (
    <PermissionGate permission="product:read">
      <Screen style={styles.screen}>
        <AppBar
          title="Products"
          subtitle={total === null ? ' ' : `${total} product${total === 1 ? '' : 's'}`}
          actions={canAdd ? <IconButton icon="add" accessibilityLabel="New product" onPress={addNew} /> : null}
        />
        <View style={styles.page}>
          <ListPage
            list={list}
            about="the products"
            part={`${listShopId}${JSON.stringify(asked)}`}
            empty={{ icon: 'cube-outline', title: 'No products yet', message: canAdd ? 'Add your first product, or scan its barcode.' : 'Products added by your team appear here.', ...(canAdd ? { actionLabel: 'New product', onAction: addNew } : {}) }}
            isFiltered={isFiltered}
            onShowAll={showAll}
            renderItem={drawRow}
          >
            {/* No document says which shop it is about: whoever has several chooses one for a new product, which starts with the one they work in. */}
            <ProductSearch search={asked.search} placeholder="Search products…" shopId={shopId} onSearch={(search) => change({ search })} onFound={({ id }) => open(id)} />
            <FilterChips options={chips} value={asked.show ?? ''} onChange={(show) => change({ show })} />
            {categories.length > 1 ? <FilterChips options={[{ value: '', label: 'All categories' }, ...categories.map((name) => ({ value: name, label: name }))]} value={asked.category ?? ''} onChange={(category) => change({ category })} /> : null}
          </ListPage>
        </View>
      </Screen>
    </PermissionGate>
  );
}

function ProductRow({ product, shopId }: { product: Product; shopId?: string }) {
  const { id, productCode, description, uom, category, sellingPrice, thumbnailUrl } = product;
  const stock = product.isTemplate || !knowsStock(product) ? null : `${resolveProductStock(product, shopId)} ${uom}`;
  const statuses = productStatuses(product, shopId);
  return (
    <Card style={styles.card}>
      <Pressable
        onPress={() => open(id)}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={[description, productCode, stock, formatCurrency(sellingPrice), ...statuses.map(({ label }) => label)].filter(Boolean).join(', ')}
        accessibilityHint="Opens the product"
      >
        <ProductImage uri={thumbnailUrl} category={category} size={44} />
        <View style={styles.main}>
          <View style={styles.who}>
            <Text style={styles.name}>{description}</Text>
            <Muted>{[productCode, category, formatCurrency(sellingPrice)].filter(Boolean).join(' · ')}</Muted>
          </View>
          <View style={styles.stock}>
            {stock ? <Text style={styles.quantity}>{stock}</Text> : null}
            <Statuses statuses={statuses} />
          </View>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Pressable>
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  page: { flex: 1, paddingHorizontal: spacing.base, paddingTop: spacing.base },
  card: { marginBottom: 0, padding: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  // With large text the stock goes below the name instead of squeezing it.
  main: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 130 },
  stock: { alignItems: 'flex-start', gap: spacing.xs },
  name: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  quantity: { fontSize: typography.size.md, fontWeight: '700', color: colors.text },
});
