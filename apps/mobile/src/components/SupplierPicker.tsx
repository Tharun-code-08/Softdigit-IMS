import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { PartyAdds } from '@/components/PartyAdds';
import { ProblemText } from '@/components/ProblemText';
import { EmptyState, Input, Muted } from '@/components/ui';
import { useDebounce } from '@/hooks/use-debounce';
import { useServerCan } from '@/hooks/use-server-can';
import { readSupplier, useSuppliersInfinite, type Supplier } from '@/hooks/use-suppliers';
import { useNoAnswer, useWorkCopy } from '@/hooks/use-work-copy';
import { ONE_TIME_SUPPLIER_CODE } from '@/lib/supplier-form';
import { asOf, searchSuppliers } from '@/lib/work-copy';
import { colors, spacing, typography } from '@/theme';

/**
 * Search box plus a short result list for choosing one supplier in a form, out of those in use. `excludeOneTime` leaves out the
 * One Time Supplier record: a purchase order to it names the seller, which this picker can't. `adds`: also the last five that
 * were picked, and "Add new". `offline`, for a document that can be made without a signal: without an answer the suppliers of the
 * phone are searched, of whom only the name, the code and the GSTIN are known.
 */
export function SupplierPicker({ onPick, excludeOneTime = false, adds, offline = false }: { onPick: (supplier: Supplier) => void; excludeOneTime?: boolean; adds?: { shopId: string }; offline?: boolean }) {
  const [search, setSearch] = useState('');
  const term = useDebounce(search, 350).trim();
  const query = useSuppliersInfinite(term, { inUse: true });
  const findsNumbers = useServerCan('document-search');
  const isLeftOut = (supplier: Supplier) => excludeOneTime && supplier.supplierCode === ONE_TIME_SUPPLIER_CODE;
  const { copy } = useWorkCopy();
  const isUnanswered = useNoAnswer(query, `search:${term}`);
  const kept = offline && isUnanswered ? copy.get('suppliers') : undefined;
  const items = useMemo(() => {
    const found: readonly Supplier[] = kept ? searchSuppliers(kept.rows, term).map((supplier) => ({ ...supplier, isActive: true })) : (query.data?.pages[0]?.items ?? []);
    return found.filter((s) => !excludeOneTime || s.supplierCode !== ONE_TIME_SUPPLIER_CODE).slice(0, 8);
  }, [query.data, excludeOneTime, kept, term]);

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
          <Input placeholder={findsNumbers ? 'Search suppliers by name, code or phone' : 'Search suppliers by name or code'} accessibilityLabel="Search suppliers" value={search} onChangeText={setSearch} autoCorrect={false} />
          {kept ? <Muted>{`No signal. Suppliers as of ${asOf(kept.readAt)}.`}</Muted> : null}
          {query.isError && !kept ? (
            <ProblemText>Could not load suppliers.</ProblemText>
          ) : items.length === 0 ? (
            <EmptyState message={query.isFetching && !kept ? 'Searching…' : term ? 'No suppliers match.' : 'No suppliers yet.'} />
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
});
