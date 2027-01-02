import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ProblemText } from '@/components/ProblemText';
import { ProductImage } from '@/components/ProductImage';
import { EmptyState, Input, Muted } from '@/components/ui';
import { useProducts, type Product } from '@/hooks/use-products';
import { useDebounce } from '@/hooks/use-debounce';
import { withoutStock } from '@/lib/saved-products';
import { colors, spacing, typography } from '@/theme';

/**
 * Search box plus a short result list for choosing a product in a form.
 * Results appear once something is typed, so a long catalogue does not push
 * the rest of the form off the screen.
 *
 * `withOldStock` false, for a form that warns by the stock: a product out of the phone comes without a figure.
 */
export function ProductPicker({
  shopId,
  onPick,
  placeholder = 'Search products by code or name',
  withOldStock = true,
}: {
  shopId?: string;
  onPick: (product: Product) => void;
  placeholder?: string;
  withOldStock?: boolean;
}) {
  const [search, setSearch] = useState('');
  const term = useDebounce(search, 350).trim();
  const query = useProducts({ shopId: shopId || undefined, isActive: true, search: term || undefined, limit: 15, page: 1 });
  // A product that only groups sizes or colours is not stocked itself, so it is never offered.
  const items = term ? (query.data?.items ?? []).filter((item) => !item.isTemplate) : [];
  const isSaved = query.data?.fromSaved === true;

  return (
    <View>
      <Input placeholder={placeholder} accessibilityLabel="Search products" value={search} onChangeText={setSearch} autoCorrect={false} />
      {!shopId ? (
        <Muted>Choose a shop first.</Muted>
      ) : !term ? null : query.isError ? (
        <ProblemText>Could not search products.</ProblemText>
      ) : items.length === 0 ? (
        <EmptyState message={query.isFetching ? 'Searching…' : isSaved ? 'You’re offline, and no product on this phone matches.' : 'No products match.'} />
      ) : (
        <>
          {isSaved ? <Muted>You’re offline. These are the products on this phone.</Muted> : null}
          {items.map((item) => (
            <Pressable
              key={item.id}
              style={styles.row}
              onPress={() => {
                onPick(isSaved && !withOldStock ? withoutStock(item) : item);
                setSearch('');
              }}
              accessibilityRole="button"
              accessibilityLabel={`Add ${item.productCode}, ${item.description}`}
            >
              <ProductImage uri={item.thumbnailUrl} category={item.category} size={36} />
              <View style={styles.text}>
                <Text style={styles.code}>{item.productCode}</Text>
                {/* What is on the phone can be days old, so it says nothing of the stock. */}
                <Muted>{isSaved ? item.description : `${item.description} · stock ${item.currentStock ?? item.totalStock ?? 0} ${item.uom}`}</Muted>
              </View>
            </Pressable>
          ))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 48,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  text: { flex: 1 },
  code: { fontSize: typography.size.base, color: colors.text, fontWeight: typography.weight.semibold as '600' },
});
