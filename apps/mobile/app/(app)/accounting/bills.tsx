import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { AppBar } from '@/components/AppBar';
import { InvoiceList } from '@/components/InvoiceList';
import { ChoiceChips } from '@/components/ShopChips';
import { SupplierBillList } from '@/components/SupplierBillList';
import { EmptyState, IconButton, Screen } from '@/components/ui';
import { useSectionLinks } from '@/hooks/use-apps';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

type Side = 'customer' | 'supplier';

/**
 * Accounting › Bills: customer bills (invoices) and, with supplier bills on, the bills suppliers sent (mobile 2.4),
 * switched with the chips at the top. "To pay" on the home opens the supplier side.
 */
export default function BillsTab() {
  const params = useLocalSearchParams<{ side?: string }>();
  const customerOn = useSectionLinks('accounting', 'receivables').some((l) => l.id === 'invoices');
  const supplierOn = useSectionLinks('accounting', 'payables').some((l) => l.id === 'supplier-bills');
  const user = useAuthStore((s) => s.user);
  const [chosen, setChosen] = useState<Side>(params.side === 'supplier' ? 'supplier' : 'customer');
  // Opened again with a side (the tab stays mounted): follow it. The chips keep that side in the address too, so
  // that asking for the other one again is a change.
  useEffect(() => {
    if (params.side === 'supplier' || params.side === 'customer') setChosen(params.side);
  }, [params.side]);
  // The side asked for when it is available, else the one that is.
  const side: Side = chosen === 'supplier' ? (supplierOn ? 'supplier' : 'customer') : customerOn ? 'customer' : 'supplier';
  const allowed = side === 'customer' ? customerOn : supplierOn;
  const readOnly = useReadOnlyPlan();
  const canCreate = !readOnly && allowed && canMakeBills(user);

  return (
    <Screen style={styles.screen}>
      <AppBar
        title="Bills"
        app="accounting"
        actions={
          canCreate ? (
            <IconButton
              icon="add"
              accessibilityLabel={side === 'customer' ? 'New invoice' : 'New supplier bill'}
              onPress={() => router.push((side === 'customer' ? '/invoices/new' : '/supplier-bills/new') as Href)}
            />
          ) : null
        }
      />
      {customerOn && supplierOn ? (
        <View style={styles.sides}>
          <ChoiceChips
            options={[
              { value: 'customer', label: 'Customer bills' },
              { value: 'supplier', label: 'Supplier bills' },
            ]}
            value={side}
            onChange={(next: Side) => {
              setChosen(next);
              router.setParams({ side: next });
            }}
          />
        </View>
      ) : null}
      {!allowed ? (
        <EmptyState icon="lock-closed-outline" message="Bills aren’t available to your role in this workspace." />
      ) : side === 'customer' ? (
        <InvoiceList inTab />
      ) : (
        <SupplierBillList />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  sides: { paddingHorizontal: spacing.base, paddingTop: spacing.sm },
});
