import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ProblemText } from '@/components/ProblemText';
import { Button, EmptyState, Input, Muted } from '@/components/ui';
import { useDebounce } from '@/hooks/use-debounce';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { formatDate } from '@/lib/format';
import { grKeys } from '@/lib/query-keys';
import { colors, spacing, typography } from '@/theme';

type Row = { id: string; grNumber: string; grDate: string; supplierName: string; shopName: string | null };

function toRow(raw: unknown): Row {
  const r = raw as { id?: string; grNumber?: string; grDate?: string; supplierName?: string; shop?: { shopName?: string } | null };
  return { id: r.id ?? '', grNumber: r.grNumber ?? '', grDate: r.grDate ?? '', supplierName: r.supplierName ?? '', shopName: r.shop?.shopName ?? null };
}

/** Chooses one posted goods receipt in a form, the newest first. A newer server also searches them by number and supplier. */
export function PostedReceiptPicker({ shopId, showsShop = false, onPick }: { shopId?: string; /** There is more than one shop. */ showsShop?: boolean; onPick: (receiptId: string) => void }) {
  const canSearch = useServerCan('document-search');
  const [typed, setTyped] = useState('');
  const search = useDebounce(typed, 350).trim();
  const params = { status: 'POSTED', shop_id: shopId, search: canSearch ? search : undefined };
  const { rows, view, error, hasMore, loadingMore, retryMore } = usePagedList<Row>({ queryKey: [...grKeys.list(params), 'picker'], path: '/goods-receipts', params, pageSize: 10, sizeParam: 'take', map: toRow, rowId: (row) => row.id });

  return (
    <View>
      {canSearch ? <Input placeholder="Search receipts by number or supplier" value={typed} onChangeText={setTyped} autoCorrect={false} accessibilityLabel="Search goods receipts" /> : null}
      {view === 'error' ? <ProblemText>{`Could not load the goods receipts.${error ? ` ${error}` : ''}`}</ProblemText> : null}
      {view === 'loading' ? <Muted>Loading…</Muted> : null}
      {view === 'empty' ? <EmptyState message={search ? 'No posted goods receipts match.' : 'No posted goods receipts yet.'} /> : null}
      {rows.map(({ id, grNumber, grDate, supplierName, shopName }) => (
        <Pressable key={id} style={({ pressed }) => [styles.row, pressed && styles.pressed]} onPress={() => onPick(id)} accessibilityRole="button" accessibilityLabel={`Choose ${grNumber}, ${supplierName}, ${formatDate(grDate)}`}>
          <Text style={styles.number}>{grNumber}</Text>
          <Muted>{[supplierName, formatDate(grDate), showsShop ? shopName : null].filter(Boolean).join(' · ')}</Muted>
        </Pressable>
      ))}
      {hasMore ? <Button label="Show more" variant="secondary" size="sm" onPress={retryMore} loading={loadingMore} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 48, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.borderLight, justifyContent: 'center' },
  pressed: { backgroundColor: colors.pressed },
  number: { fontSize: typography.size.base, color: colors.text, fontWeight: typography.weight.semibold as '600' },
});
