import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PartyAdds } from '@/components/PartyAdds';
import { EmptyState, Input, Muted } from '@/components/ui';
import { readCustomerChoice, useCustomerChoices } from '@/hooks/use-customer-choices';
import type { Customer } from '@/hooks/use-customers';
import { useDebounce } from '@/hooks/use-debounce';
import { offeredCustomers } from '@/lib/customer-choice';
import { colors, spacing, typography } from '@/theme';

/**
 * Search box plus a short result list for choosing one customer in a form. Each row names the
 * customer's shop; switched-off customers are not offered. `shopId` keeps to one shop (the till).
 * `adds`: also the last five that were picked, and "Add new", for a document of this shop.
 */
export function CustomerPicker({ onPick, shopId, adds }: { onPick: (customer: Customer) => void; shopId?: string; adds?: { shopId: string } }) {
  const [search, setSearch] = useState('');
  const term = useDebounce(search, 350).trim();
  const query = useCustomerChoices(term, shopId);
  const items = offeredCustomers(query.data ?? []);

  return (
    <PartyAdds
      kind="customer"
      typed={search}
      adds={adds}
      nameOf={(customer) => customer.customerName}
      read={readCustomerChoice}
      onPick={(customer) => {
        onPick(customer);
        setSearch('');
      }}
    >
      {(pick) => (
        <>
          <Input placeholder="Search customers by name or code" value={search} onChangeText={setSearch} autoCorrect={false} />
          {query.isError && !query.data ? (
            <Muted style={styles.error}>Could not load customers.</Muted>
          ) : items.length === 0 ? (
            <EmptyState message={query.isFetching ? 'Searching…' : term ? 'No customers match.' : 'No customers yet.'} />
          ) : (
            items.map((item) => (
              <Pressable key={item.id} style={styles.row} onPress={() => pick(item)} accessibilityRole="button" accessibilityLabel={`Choose ${item.customerName}`}>
                <Ionicons name="person-outline" size={24} color={colors.primary} />
                <View style={styles.text}>
                  <Text style={styles.name}>{item.customerName}</Text>
                  <Muted>{[item.customerCode, item.phone, item.shop?.shopName].filter(Boolean).join(' · ')}</Muted>
                </View>
              </Pressable>
            ))
          )}
        </>
      )}
    </PartyAdds>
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
