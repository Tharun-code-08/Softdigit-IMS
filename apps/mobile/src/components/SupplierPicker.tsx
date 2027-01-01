import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { PartyAdds } from '@/components/PartyAdds';
import { EmptyState, Input, Muted } from '@/components/ui';
import { useDebounce } from '@/hooks/use-debounce';
import { useServerCan } from '@/hooks/use-server-can';
import { readSupplier, useSuppliersInfinite, type Supplier } from '@/hooks/use-suppliers';
import { ONE_TIME_SUPPLIER_CODE } from '@/lib/supplier-form';
import { colors, spacing, typography } from '@/theme';

/**
 * Search box plus a short result list for choosing one supplier in a form, out of those in use. `excludeOneTime` leaves out the
 * One Time Supplier record: a purchase order to it names the seller, which this picker can't. `adds`: also the last five that
 * were picked, and "Add new".
 */
export function SupplierPicker({ onPick, excludeOneTime = false, adds }: { onPick: (supplier: Supplier) => void; excludeOneTime?: boolean; adds?: { shopId: string } }) {
  const [search, setSearch] = useState('');
  const term = useDebounce(search, 350).trim();
  const query = useSuppliersInfinite(term, { inUse: true });
  const findsNumbers = useServerCan('document-search');
  const isLeftOut = (supplier: Supplier) => excludeOneTime && supplier.supplierCode === ONE_TIME_SUPPLIER_CODE;
  const items = useMemo(
    () => (query.data?.pages[0]?.items ?? []).filter((s) => !excludeOneTime || s.supplierCode !== ONE_TIME_SUPPLIER_CODE).slice(0, 8),
    [query.data, excludeOneTime],
  );

  return (
    <PartyAdds
      kind="supplier"
      typed={search}
      adds={adds}
      nameOf={(supplier) => supplier.supplierName}
      read={readSupplier}
      refuses={(supplier) => (isLeftOut(supplier) ? 'A one-time supplier cannot be chosen here.' : null)}
      onPick={(supplier) => {
        onPick(supplier);
        setSearch('');
      }}
    >
      {(pick) => (
        <>
          <Input placeholder={findsNumbers ? 'Search suppliers by name, code or phone' : 'Search suppliers by name or code'} value={search} onChangeText={setSearch} autoCorrect={false} />
          {query.isError ? (
            <Muted style={styles.error}>Could not load suppliers.</Muted>
          ) : items.length === 0 ? (
            <EmptyState message={query.isFetching ? 'Searching…' : term ? 'No suppliers match.' : 'No suppliers yet.'} />
          ) : (
            items.map((item) => (
              <Pressable key={item.id} style={styles.row} onPress={() => pick(item)} accessibilityRole="button" accessibilityLabel={`Choose ${item.supplierName}`}>
                <Text style={styles.name}>{item.supplierName}</Text>
                <Muted>{[item.supplierCode, item.taxId].filter(Boolean).join(' · ')}</Muted>
              </Pressable>
            ))
          )}
        </>
      )}
    </PartyAdds>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 48, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.borderLight, justifyContent: 'center' },
  name: { fontSize: typography.size.base, color: colors.text, fontWeight: typography.weight.semibold as '600' },
  error: { color: colors.danger },
});
