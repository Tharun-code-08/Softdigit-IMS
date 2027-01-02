import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PartyAdds } from '@/components/PartyAdds';
import { ProblemText } from '@/components/ProblemText';
import { Button, EmptyState, Input, Muted } from '@/components/ui';
import { readCustomerChoice, useCustomerChoices } from '@/hooks/use-customer-choices';
import type { Customer } from '@/hooks/use-customers';
import { useDebounce } from '@/hooks/use-debounce';
import { useShopScope } from '@/hooks/use-shop-scope';
import { offeredCustomers } from '@/lib/customer-choice';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';
import { colors, spacing, typography } from '@/theme';

/**
 * Search box plus a short result list for choosing one customer in a form. Each row names the
 * customer's shop; switched-off customers are not offered. `shopId` keeps to one shop (the till).
 * `adds`: also the last five that were picked, and "Add new", for a document of this shop. Its customers come first, and
 * those of other shops after one more tap. `onWalkIn`: also somebody who is none of the customers, for a bill.
 */
export function CustomerPicker({ onPick, shopId, adds, onWalkIn }: { onPick: (customer: Customer) => void; shopId?: string; adds?: { shopId: string }; onWalkIn?: () => void }) {
  const [search, setSearch] = useState('');
  const [isEverywhere, setEverywhere] = useState(false);
  const { shops } = useShopScope();
  const term = useDebounce(search, 350).trim();
  /** The shop whose customers come first, where there is more than one. */
  const first = adds && shops.length > 1 && !isEverywhere ? adds.shopId : '';
  const query = useCustomerChoices(term, shopId ?? (first || undefined));
  // The shop's own record for walk-in customers has a row of its own then.
  const items = offeredCustomers((query.data ?? []).filter(({ customerCode }) => !onWalkIn || customerCode !== WALK_IN_CUSTOMER_CODE));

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
          <Input placeholder="Search customers by name or code" accessibilityLabel="Search customers" value={search} onChangeText={setSearch} autoCorrect={false} />
          {onWalkIn ? (
            <Pressable style={styles.row} onPress={onWalkIn} accessibilityRole="button" accessibilityLabel="Choose a walk-in customer">
              <Ionicons name="walk-outline" size={24} color={colors.primary} />
              <View style={styles.text}>
                <Text style={styles.name}>Walk-in customer</Text>
                <Muted>Somebody who is not in the list</Muted>
              </View>
            </Pressable>
          ) : null}
          {query.isError && !query.data ? (
            <ProblemText>Could not load customers.</ProblemText>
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
          {first ? <Button label="Look in all shops" icon="storefront-outline" variant="ghost" size="sm" onPress={() => setEverywhere(true)} /> : null}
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
});
