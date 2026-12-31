import { useState } from 'react';
import { View, StyleSheet, Alert, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PermissionGate } from '@/components/PermissionGate';
import { PagedList } from '@/components/PagedList';
import { SearchBar } from '@/components/SearchBar';
import { useDeleteBarcode } from '@/hooks/use-barcodes';
import { usePagedList } from '@/hooks/use-paged-list';
import { Screen, ListRow, Badge, colors } from '@/components/ui';
import { spacing } from '@/theme';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

type BarcodeRow = {
  id: string;
  barcode: string;
  barcodeType: string;
  isPrimary: boolean;
  product: { productCode: string; description: string };
  supplier?: { supplierName: string } | null;
};

export default function BarcodeManagementScreen() {
  const [search, setSearch] = useState('');
  // Removing a link needs the right to change products.
  const canRemove = hasPermission(useAuthStore((s) => s.user), 'product:write');
  const term = search.trim();
  const list = usePagedList<BarcodeRow>({
    queryKey: ['barcodes', 'list', term, 'pages'],
    path: '/barcodes',
    params: { search: term || undefined },
    pageSize: 50,
    map: (raw) => raw as BarcodeRow,
    rowId: (row) => row.id,
  });

  const deleteBarcode = useDeleteBarcode();

  const confirmDelete = (item: BarcodeRow) => {
    confirmAlert(
      'Delete barcode mapping',
      `Are you sure you want to delete the barcode ${item.barcode} mapped to ${item.product.description}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteBarcode.mutateAsync(item.id);
              showToast('Barcode removed');
              list.refresh();
            } catch (err) {
              Alert.alert('Not deleted', getApiErrorMessage(err, 'Failed to delete barcode mapping.'));
            }
          },
        },
      ]
    );
  };

  const renderItem = (item: BarcodeRow) => {
    const subtitle = [
      `${item.product.productCode} — ${item.product.description}`,
      item.supplier?.supplierName ? `Supplier: ${item.supplier.supplierName}` : null
    ].filter(Boolean).join('\n');

    const rightElement = (
      <View style={styles.rightContainer}>
        {item.isPrimary && (
          <Ionicons name="star" size={16} color={colors.warning} style={{ marginRight: spacing.sm }} />
        )}
        <Badge label={item.barcodeType} tone={item.barcodeType === 'INTERNAL' ? 'default' : 'primary'} />
        {canRemove ? (
          <Pressable
            onPress={() => confirmDelete(item)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Delete barcode ${item.barcode}`}
            style={styles.deleteBtn}
            disabled={deleteBarcode.isPending}
          >
            <Ionicons name="trash-outline" size={20} color={colors.danger} />
          </Pressable>
        ) : null}
      </View>
    );

    return (
      <ListRow
        title={item.barcode}
        subtitle={subtitle}
        right={rightElement}
      />
    );
  };

  return (
    <PermissionGate permission="product:read">
      <Screen style={styles.screen}>
        <SearchBar placeholder="Search barcode or product..." onSearch={setSearch} />
        <PagedList
          list={list}
          failedMessage="Could not load the barcode registry."
          empty={{ message: term ? 'No matching barcodes found.' : 'No registered barcodes.', icon: 'barcode-outline' }}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  listContent: { paddingBottom: spacing.lg },
  rightContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  deleteBtn: {
    padding: spacing.xs,
    marginLeft: spacing.sm,
  },
});
