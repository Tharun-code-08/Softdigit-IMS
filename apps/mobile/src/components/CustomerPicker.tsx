import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { EmptyState, Input, Muted } from '@/components/ui';
import { useCustomersInfinite, type Customer } from '@/hooks/use-master-data';
import { useDebounce } from '@/hooks/use-debounce';
import { colors, spacing, typography } from '@/theme';

/** Search box plus a short result list for choosing one customer in a form. */
export function CustomerPicker({ onPick }: { onPick: (customer: Customer) => void }) {
  const [search, setSearch] = useState('');
  const term = useDebounce(search, 350).trim();
  const query = useCustomersInfinite(term);
  const items = useMemo(() => (query.data?.pages[0]?.items ?? []).slice(0, 8), [query.data]);

  return (
    <View>
      <Input placeholder="Search customers by name or code" value={search} onChangeText={setSearch} autoCorrect={false} />
      {query.isError ? (
        <Muted style={styles.error}>Could not load customers.</Muted>
      ) : items.length === 0 ? (
        <EmptyState message={query.isFetching ? 'Searching…' : term ? 'No customers match.' : 'No customers yet.'} />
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
            accessibilityLabel={`Choose ${item.customerName}`}
          >
            <Ionicons name="person-outline" size={24} color={colors.primary} />
            <View style={styles.text}>
              <Text style={styles.name}>{item.customerName}</Text>
              <Muted>{[item.customerCode, item.phone].filter(Boolean).join(' · ')}</Muted>
            </View>
          </Pressable>
        ))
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
  name: { fontSize: typography.size.base, color: colors.text, fontWeight: typography.weight.semibold as '600' },
  error: { color: colors.danger },
});
