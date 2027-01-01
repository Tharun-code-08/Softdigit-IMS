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

const SIDES = [{ value: 'customer', label: 'Customer bills' }, { value: 'supplier', label: 'Supplier bills' }] as const;
type Side = (typeof SIDES)[number]['value'];
/** What both lists read from the address. The search for a customer finds no supplier, so none of it goes along to the other side. */
const OF_ONE_SIDE = { search: undefined, status: undefined, from: undefined, to: undefined };

/**
 * Accounting › Bills: customer bills (invoices) and, with supplier bills on, the bills suppliers sent, switched with the chips at the top.
 * The side stands in the address, as the search and the filters of each list do: "To pay" on the home opens the supplier side.
 */
export default function BillsTab() {
  const params = useLocalSearchParams<{ side?: string }>();
  const customerOn = useSectionLinks('accounting', 'receivables').some((l) => l.id === 'invoices');
  const supplierOn = useSectionLinks('accounting', 'payables').some((l) => l.id === 'supplier-bills');
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  // The side asked for when it is available, else the one that is.
  const wantsSupplier = params.side === 'supplier';
  const side: Side = (wantsSupplier && supplierOn) || !customerOn ? 'supplier' : 'customer';
  const allowed = side === 'customer' ? customerOn : supplierOn;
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
          <ChoiceChips options={SIDES} value={side} onChange={(next: Side) => (next === side ? undefined : router.setParams({ ...OF_ONE_SIDE, side: next }))} />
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
