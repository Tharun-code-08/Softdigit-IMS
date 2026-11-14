import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Link, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SearchBar } from '@/components/SearchBar';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { ProductImage } from '@/components/ProductImage';
import { EmptyState, ListRow, Screen } from '@/components/ui';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useProductsInfinite } from '@/hooks/use-products';
import { useCustomersInfinite, useSuppliersInfinite } from '@/hooks/use-master-data';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId } from '@/lib/shop-scope';
import { colors, spacing, typography } from '@/theme';

type Kind = 'products' | 'customers' | 'suppliers';
const KINDS: { key: Kind; label: string }[] = [
  { key: 'products', label: 'Products' },
  { key: 'customers', label: 'Customers' },
  { key: 'suppliers', label: 'Suppliers' },
];

type Row = { id: string; title: string; subtitle: string; href: Href; left: React.ReactElement };

export default function SearchScreen() {
  const user = useAuthStore((s) => s.user);
  const shopId = defaultShopId(user);
  const config = useMobileConfig();
  // Only the modules this account may use, as decided by the server configuration.
  const available = KINDS.filter((kind) => config.data?.modules[kind.key]?.usable);
  const [selected, setSelected] = useState<Kind>('products');
  const kind: Kind | undefined = available.some((k) => k.key === selected) ? selected : available[0]?.key;
  const [search, setSearch] = useState('');
  const term = search.trim();

  const products = useProductsInfinite({ search: term || undefined, shopId: shopId || undefined, isActive: true });
  const customers = useCustomersInfinite(term);
  const suppliers = useSuppliersInfinite(term);
  const query = kind === 'customers' ? customers : kind === 'suppliers' ? suppliers : products;

  const rows: Row[] = useMemo(() => {
    if (kind === 'customers') {
      return (customers.data?.pages.flatMap((p) => p.items) ?? []).map((c) => ({
        id: c.id,
        title: c.customerName,
        subtitle: [c.customerCode, c.phone, c.city].filter(Boolean).join(' · '),
        href: `/customers/${c.id}` as Href,
        left: <Ionicons name="person-outline" size={26} color={colors.primary} />,
      }));
    }
    if (kind === 'suppliers') {
      return (suppliers.data?.pages.flatMap((p) => p.items) ?? []).map((s) => ({
        id: s.id,
        title: s.supplierName,
        subtitle: [s.supplierCode, s.contactPerson, s.city].filter(Boolean).join(' · '),
        href: `/suppliers/${s.id}` as Href,
        left: <Ionicons name="business-outline" size={26} color={colors.primary} />,
      }));
    }
    return (products.data?.pages.flatMap((p) => p.items) ?? []).map((p) => ({
      id: p.id,
      title: p.productCode,
      subtitle: `${p.description} · ${p.uom} · stock ${p.currentStock ?? p.totalStock ?? 0}`,
      href: `/products/${p.id}` as Href,
      left: <ProductImage uri={p.thumbnailUrl} category={p.category} />,
    }));
  }, [kind, customers.data, suppliers.data, products.data]);

  if (config.isPending) {
    return (
      <Screen>
        <ListSkeleton />
      </Screen>
    );
  }
  if (!kind) {
    return (
      <Screen>
        <EmptyState icon="search-outline" message="Search is not available for your account." />
      </Screen>
    );
  }

  return (
    <Screen style={styles.screen}>
      <SearchBar placeholder={`Search ${kind}…`} onSearch={setSearch} />
      {available.length > 1 ? (
        <View style={styles.tabs} accessibilityRole="tablist">
          {available.map((item) => {
            const active = item.key === kind;
            return (
              <Pressable
                key={item.key}
                onPress={() => setSelected(item.key)}
                style={[styles.tab, active && styles.tabActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {query.isLoading ? (
        <ListSkeleton />
      ) : query.isError ? (
        <ErrorState message={`Could not search ${kind}.`} onRetry={() => query.refetch()} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row) => row.id}
          keyboardShouldPersistTaps="handled"
          onEndReached={() => {
            if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
          }}
          onEndReachedThreshold={0.5}
          ListFooterComponent={<ListFooterLoader loading={query.isFetchingNextPage} />}
          ListEmptyComponent={
            <EmptyState icon="search-outline" message={term ? `No ${kind} match "${term}".` : `No ${kind} found.`} />
          }
          renderItem={({ item }) => (
            <Link href={item.href} asChild>
              <ListRow title={item.title} subtitle={item.subtitle} left={item.left} />
            </Link>
          )}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  tabs: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  tab: {
    minHeight: 44,
    paddingHorizontal: spacing.base,
    justifyContent: 'center',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  tabActive: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  tabText: { fontSize: typography.size.base, color: colors.text },
  tabTextActive: { color: colors.primary, fontWeight: typography.weight.semibold as '600' },
});
