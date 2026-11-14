import { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { PermissionGate } from '@/components/PermissionGate';
import { stockStatus, resolveProductStock, useProductsInfinite, type Product } from '@/hooks/use-products';
import { useDashboard } from '@/hooks/use-dashboard';
import { lookupBarcode } from '@/hooks/use-barcodes';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { AppBar } from '@/components/AppBar';
import { SearchBar } from '@/components/SearchBar';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { ProductImage } from '@/components/ProductImage';
import { showToast } from '@/components/Toast';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId } from '@/lib/shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { Badge, EmptyState, IconButton, Screen, type Tone } from '@/components/ui';
import { colors, radius, spacing, typography } from '@/theme';

const STATUS: Record<'in' | 'low' | 'out', { label: string; tone: Tone }> = {
  in: { label: 'In stock', tone: 'success' },
  low: { label: 'Low stock', tone: 'warning' },
  out: { label: 'Out of stock', tone: 'danger' },
};

export default function ProductsScreen() {
  const user = useAuthStore((s) => s.user);
  const shopId = defaultShopId(user);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  // Category names come with the dashboard summary (already cached for Home).
  const categories = useDashboard().data?.categoryBreakdown ?? [];
  const filters = useMemo(
    () => ({ search: search.trim() || undefined, shopId: shopId || undefined, isActive: true, category: category || undefined, limit: 30 }),
    [search, shopId, category],
  );
  const query = useProductsInfinite(filters);
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const total = query.data?.pages[0]?.meta.total;

  async function onScanned(code: string) {
    try {
      const result = await lookupBarcode(code, shopId || undefined);
      if (result.found) {
        setScannerOpen(false);
        router.push(`/products/${result.product.id}` as Href);
        return true;
      }
      showToast(`No product for barcode ${code}`, 'error');
      return false;
    } catch (err) {
      showToast(getApiErrorMessage(err, 'Could not look up the barcode.'), 'error');
      return false;
    }
  }

  const header = (
    <View>
      <View style={styles.toolbar}>
        <SearchBar placeholder="Search products…" onSearch={setSearch} style={styles.search} />
        <IconButton icon="barcode-outline" accessibilityLabel="Scan a barcode to open a product" onPress={() => setScannerOpen(true)} />
      </View>
      {categories.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {[{ category: '', count: 0 }, ...categories].map((c) => {
            const selected = c.category === category;
            return (
              <Pressable
                key={c.category || 'all'}
                onPress={() => setCategory(c.category)}
                style={[styles.chip, selected && styles.chipSelected]}
                hitSlop={{ top: 4, bottom: 4 }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{c.category || 'All'}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );

  return (
    <PermissionGate permission="product:read">
      <Screen style={styles.screen}>
        <AppBar title="Products" subtitle={total != null ? `${total} product${total === 1 ? '' : 's'}` : ' '} />
        <FlatList
          style={styles.list}
          contentContainerStyle={styles.listContent}
          data={items}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={() => query.refetch()} />}
          onEndReached={() => {
            if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
          }}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={header}
          ListFooterComponent={
            <View>
              <ListFooterLoader loading={query.isFetchingNextPage} />
              {total != null && items.length > 0 && !query.hasNextPage ? (
                <Text style={styles.footer}>{`All ${total} products shown`}</Text>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            query.isLoading ? (
              <ListSkeleton />
            ) : query.isError ? (
              <ErrorState message={getApiErrorMessage(query.error, 'Could not load products.')} onRetry={() => query.refetch()} />
            ) : (
              <EmptyState icon="cube-outline" title="No products found" message={search || category ? 'Try another search or category.' : 'Products added on the web app appear here.'} />
            )
          }
          renderItem={({ item, index }) => <ProductRow product={item} shopId={shopId} first={index === 0} />}
        />
        <BarcodeScanner visible={scannerOpen} title="Scan a product" onClose={() => setScannerOpen(false)} onScanned={onScanned} />
      </Screen>
    </PermissionGate>
  );
}

function ProductRow({ product, shopId, first }: { product: Product; shopId: string; first: boolean }) {
  const stock = resolveProductStock(product, shopId || undefined);
  const status = STATUS[stockStatus(product, shopId || undefined)];
  return (
    <Pressable
      onPress={() => router.push(`/products/${product.id}` as Href)}
      style={({ pressed }) => [styles.row, first && styles.rowFirst, pressed && styles.rowPressed]}
      accessibilityRole="button"
      accessibilityLabel={`${product.productCode}, ${product.description}, ${stock} ${product.uom}, ${status.label}`}
    >
      <ProductImage uri={product.thumbnailUrl} category={product.category} size={44} />
      <View style={styles.rowMain}>
        <Text style={styles.code} numberOfLines={1}>
          {product.productCode}
        </Text>
        <Text style={styles.description} numberOfLines={1}>
          {product.description}
        </Text>
        <Text style={styles.meta} numberOfLines={1}>
          {[product.uom, product.category].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <View style={styles.rowRight}>
        <Text style={styles.qty}>{stock}</Text>
        <Badge label={status.label} tone={status.tone} />
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  list: { flex: 1 },
  listContent: { paddingHorizontal: spacing.base, paddingBottom: spacing['2xl'] },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: spacing.base, marginBottom: spacing.md },
  search: { flex: 1, marginBottom: 0 },
  chips: { gap: spacing.sm, paddingBottom: spacing.md },
  chip: {
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  chipSelected: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  chipText: { fontSize: typography.size.sm, color: colors.textSecondary, fontWeight: '500' },
  chipTextSelected: { color: colors.primaryText, fontWeight: '600' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.card,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  rowFirst: { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  rowPressed: { backgroundColor: colors.pressed },
  rowMain: { flex: 1 },
  code: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  description: { fontSize: typography.size.sm, color: colors.textSecondary, marginTop: 1 },
  meta: { fontSize: typography.size.xs, color: colors.muted, marginTop: 1 },
  rowRight: { alignItems: 'flex-end', gap: 4 },
  qty: { fontSize: typography.size.md, fontWeight: '700', color: colors.text },
  footer: { textAlign: 'center', color: colors.muted, fontSize: typography.size.xs, marginTop: spacing.md },
});
