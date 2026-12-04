import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EmptyState, Input, Muted } from '@/components/ui';
import { useSuppliersInfinite, type Supplier } from '@/hooks/use-master-data';
import { useDebounce } from '@/hooks/use-debounce';
import { colors, spacing, typography } from '@/theme';

/** The company's One Time Supplier record: a purchase order to it names the seller, which this picker can't. */
const ONE_TIME_SUPPLIER_CODE = 'ONE-TIME';

/**
 * Search box plus a short result list for choosing one supplier in a form. `excludeOneTime` leaves out the One Time
 * Supplier record (for a new purchase order, which needs the one-time seller's details).
 */
export function SupplierPicker({ onPick, excludeOneTime = false }: { onPick: (supplier: Supplier) => void; excludeOneTime?: boolean }) {
  const [search, setSearch] = useState('');
  const term = useDebounce(search, 350).trim();
  const query = useSuppliersInfinite(term);
  const items = useMemo(
    () => (query.data?.pages[0]?.items ?? []).filter((s) => !excludeOneTime || s.supplierCode !== ONE_TIME_SUPPLIER_CODE).slice(0, 8),
    [query.data, excludeOneTime],
  );

  return (
    <View>
      <Input placeholder="Search suppliers by name or code" value={search} onChangeText={setSearch} autoCorrect={false} />
      {query.isError ? (
        <Muted style={styles.error}>Could not load suppliers.</Muted>
      ) : items.length === 0 ? (
        <EmptyState message={query.isFetching ? 'Searching…' : term ? 'No suppliers match.' : 'No suppliers yet.'} />
      ) : (
        items.map((item) => (
          <Pressable
            key={item.id}
            style={styles.row}
            onPress={() => {
              onPick(item);
              setSearch('');
            }}
            accessibilityRole="button"
            accessibilityLabel={`Choose ${item.supplierName}`}
          >
            <Text style={styles.name}>{item.supplierName}</Text>
            <Muted>{[item.supplierCode, item.taxId].filter(Boolean).join(' · ')}</Muted>
          </Pressable>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 48, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.borderLight, justifyContent: 'center' },
  name: { fontSize: typography.size.base, color: colors.text, fontWeight: typography.weight.semibold as '600' },
  error: { color: colors.danger },
});
