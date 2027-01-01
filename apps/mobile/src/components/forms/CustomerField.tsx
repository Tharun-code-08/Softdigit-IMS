import { StyleSheet, Text } from 'react-native';
import { confirmAction } from '@/components/ConfirmSheet';
import { CustomerPicker } from '@/components/CustomerPicker';
import { MarkedGroup } from '@/components/kit/Fields';
import { Button, Card, Muted, Subtitle } from '@/components/ui';
import { otherShopOf, pickedCustomer, type PickedCustomer } from '@/lib/customer-choice';
import { colors, typography } from '@/theme';

/**
 * Whose order, quote, bill or return it is: the search, and then the one that was picked. A customer belongs to a shop, and the document is made
 * there: one of another shop than the document's is asked about first.
 */
export function CustomerField({ what, customer, shopId, disabled = false, error, onPick, onClear, onWalkIn }: {
  /** "order", "quote", "bill" or "return", for the question. */
  what: string;
  customer: PickedCustomer | null;
  /** The shop of the document, '' while none is chosen. */
  shopId: string;
  disabled?: boolean;
  error?: string;
  onPick: (customer: PickedCustomer) => void;
  onClear: () => void;
  /** For a document that can be made for somebody who is none of the customers. */
  onWalkIn?: () => void;
}) {
  async function pick(picked: PickedCustomer) {
    const other = otherShopOf(picked, shopId);
    const isSure = other === null || (await confirmAction({ title: `Make this ${what} in ${other}?`, message: `${picked.customerName} belongs there.`, confirmLabel: `Make it in ${other}`, icon: 'storefront-outline' }));
    if (isSure) onPick(picked);
  }

  return (
    <MarkedGroup error={error}>
      <Subtitle>Customer</Subtitle>
      {customer ? (
        <Card>
          <Text style={styles.name}>{customer.customerName}</Text>
          <Muted>{[customer.customerCode, customer.shopName].filter(Boolean).join(' · ')}</Muted>
          {disabled ? null : <Button label="Change customer" variant="secondary" size="sm" onPress={onClear} />}
        </Card>
      ) : disabled ? null : <CustomerPicker adds={{ shopId }} onPick={(picked) => void pick(pickedCustomer(picked))} onWalkIn={onWalkIn} />}
    </MarkedGroup>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
});
