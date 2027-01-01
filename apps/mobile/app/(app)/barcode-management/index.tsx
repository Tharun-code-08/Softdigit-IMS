import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { FoldedRow, ListPage } from '@/components/kit/ListPage';
import { PermissionGate } from '@/components/PermissionGate';
import { showToast } from '@/components/Toast';
import { Button, Screen } from '@/components/ui';
import { refreshBarcodes, removeBarcode, useBarcodeList, type BarcodeRow } from '@/hooks/use-barcodes';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { barcodeKind } from '@/lib/barcode-words';
import { describeError } from '@/lib/errors';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** Every barcode of the company with its product. They are added on the page of the product. */
export default function BarcodeManagementScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  // Removing one needs the right to change products.
  const canRemove = !isReadOnly && hasPermission(user, 'product:write');
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const list = useBarcodeList(asked.search);
  const [removing, setRemoving] = useState<string | null>(null);

  async function remove({ id, barcode, product }: BarcodeRow): Promise<void> {
    const isSure = await confirmAction({ title: `Remove barcode ${barcode}?`, message: `A scan of it then no longer finds ${product.description}.`, confirmLabel: 'Remove', tone: 'danger', icon: 'trash-outline' });
    if (!isSure) return;
    setRemoving(id);
    try {
      await removeBarcode(id);
      showToast('Barcode removed');
    } catch (error) {
      const { status, message } = describeError(error);
      // It is gone already, such as after an answer that got lost.
      if (status === 404) showToast('Barcode removed');
      else showToast(message, 'error', 4000);
    } finally {
      setRemoving(null);
      void refreshBarcodes();
    }
  }

  return (
    <PermissionGate permission="product:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the barcodes"
          part={JSON.stringify(asked)}
          search={{ value: asked.search, placeholder: 'Search barcode or product…', onSearch: (search) => change({ search }) }}
          empty={{ icon: 'barcode-outline', title: 'No registered barcodes', message: 'Barcodes are added on the page of a product, or when a scan finds none.' }}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={(row) => (
            <FoldedRow
              title={row.barcode}
              text={`${row.product.productCode} · ${row.product.description}`}
              statuses={[...(row.isPrimary ? [{ label: 'Main', tone: 'primary' as const }] : []), { label: barcodeKind(row.barcodeType), tone: 'default' as const }]}
              facts={row.supplier ? [{ label: 'Supplier', value: row.supplier.supplierName }] : []}
              open={{ label: 'Open the product', onPress: () => router.push(`/products/${row.product.id}` as Href) }}
            >
              {canRemove ? <Button label="Remove" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Remove barcode ${row.barcode}`} onPress={() => void remove(row)} loading={removing === row.id} disabled={removing !== null} /> : null}
            </FoldedRow>
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
