import { Alert, ScrollView, RefreshControl, View, StyleSheet } from 'react-native';
import { Link, router, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { DetailField } from '@/components/DetailField';
import { SectionHeader } from '@/components/SectionHeader';
import { AuditInfo } from '@/components/AuditInfo';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { useGoodsReceipt, usePostGoodsReceipt } from '@/hooks/use-goods-receipts';
import { useAuthStore } from '@/store/authStore';
import { canMakeBills, hasPermission } from '@/lib/permissions';
import { useSectionLinks } from '@/hooks/use-apps';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { NOT_KNOWN_WORDS, settleAction } from '@/lib/action-outcome';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatCurrency, formatDate, humanizeCode } from '@/lib/format';
import { Button, Card, ListRow, Muted, Screen, Title } from '@/components/ui';
import { spacing } from '@/theme';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';

export default function GoodsReceiptDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const query = useGoodsReceipt(id ?? '');
  const postGr = usePostGoodsReceipt();
  const canPost = hasPermission(user, 'goods_receipt:create');
  const gr = query.data;
  // Mobile 2.4: bill a posted receipt that has no bill yet (the server checks again).
  const billsOn = useSectionLinks('accounting', 'payables').some((l) => l.id === 'supplier-bills');
  const canBill = billsOn && canMakeBills(user) && gr?.status === 'POSTED' && (gr.supplierBills?.length ?? 0) === 0;
  // Mobile 3.4: send goods of a posted receipt back to the supplier (the server checks again).
  const returnsOn = useSectionLinks('inventory', 'procurement').some((l) => l.id === 'supplier-returns');
  const readOnly = useReadOnlyPlan();
  const canReturn = !readOnly && returnsOn && hasPermission(user, 'shop:write') && gr?.status === 'POSTED';

  function onPost() {
    if (!id) return;
    confirmAlert('Post the receipt?', 'The goods are added to stock.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Post',
        onPress: async () => {
          try {
            await postGr.mutateAsync(id);
            showToast('Goods receipt posted. Stock updated.');
          } catch (err) {
            const end = await settleAction(err, async () => (await query.refetch()).data?.status === 'POSTED');
            if (end === 'done') showToast('Goods receipt posted. Stock updated.');
            else if (end === 'unknown') Alert.alert('Not known yet', NOT_KNOWN_WORDS);
            else {
              const said = getApiErrorMessage(err);
              // The phone cannot change a saved draft: a missing date is added on the website.
              Alert.alert('Not posted', /expiry date is required/i.test(said) ? `${said}. Add the date to this draft on the website, then post it.` : said);
            }
          }
        },
      },
    ]);
  }

  return (
    <PermissionGate permission="goods_receipt:read">
      <Screen>
        <ScrollView refreshControl={<RefreshControl refreshing={query.isFetching} onRefresh={() => void query.refetch()} />}>
          {query.isLoading ? (
            <DetailSkeleton />
          ) : query.isError ? (
            <ErrorState message={getApiErrorMessage(query.error, 'Could not load goods receipt.')} onRetry={() => query.refetch()} />
          ) : !gr ? (
            <ErrorState message="Goods receipt not found." />
          ) : (
            <>
              <Title>{gr.grNumber}</Title>
              <View style={styles.badgeRow}>
                <StatusBadge status={gr.status} />
              </View>

              <Card>
                <DetailField label="Supplier" value={gr.supplierName} />
                <DetailField label="Receipt date" value={formatDate(gr.grDate)} />
                <DetailField label="Shop" value={gr.shop?.shopName ?? gr.shopId} />
                <DetailField label="Receipt type" value={humanizeCode(gr.receiptType)} />
                <DetailField label="Source" value={humanizeCode(gr.receiptSource)} />
                <DetailField label="Total value" value={formatCurrency(gr.totalValue)} />
                {gr.supplierRef ? <DetailField label="Supplier’s reference" value={gr.supplierRef} /> : null}
                {gr.remarks ? <DetailField label="Remarks" value={gr.remarks} /> : null}
                {gr.postedAt ? <DetailField label="Posted" value={formatDate(gr.postedAt)} /> : null}
              </Card>

              <SectionHeader title="Lines" count={gr.items.length} icon="list-outline" />
              {gr.items.map((item) => (
                <Card key={item.id}>
                  <Muted>{item.product.productCode}</Muted>
                  <Muted>{item.product.description}</Muted>
                  <DetailField label="Quantity" value={`${item.quantity} ${item.uom}`} />
                  <DetailField label="Rate" value={formatCurrency(item.purchaseRate)} />
                  <DetailField label="Value" value={formatCurrency(item.lineValue)} />
                  {item.batchNumber ? <DetailField label="Batch" value={item.batchNumber} /> : null}
                </Card>
              ))}

              {gr.supplierBills?.length ? (
                <>
                  <SectionHeader title="Supplier bills" count={gr.supplierBills.length} icon="document-text-outline" />
                  {gr.supplierBills.map((bill) => (
                    <Link key={bill.id} href={`/supplier-bills/${bill.id}` as Href} asChild>
                      <ListRow title={`${bill.billNumber} · ${formatCurrency(bill.totalValue)}`} subtitle={`${formatDate(bill.billDate)} · ${humanizeCode(bill.status)}`} />
                    </Link>
                  ))}
                </>
              ) : null}

              <AuditInfo createdAt={gr.createdAt} updatedAt={gr.updatedAt} />

              {canBill ? (
                <View style={styles.actions}>
                  <Button label="Make supplier bill" icon="document-text-outline" variant="secondary" onPress={() => router.push(`/supplier-bills/from-receipt?grId=${gr.id}` as Href)} />
                </View>
              ) : null}

              {canReturn ? (
                <View style={styles.actions}>
                  <Button label="Return to supplier" icon="arrow-undo-outline" variant="secondary" onPress={() => router.push(`/supplier-returns/new?grId=${gr.id}` as Href)} />
                </View>
              ) : null}

              {gr.status === 'DRAFT' && canPost ? (
                <View style={styles.actions}>
                  <Button label="Post receipt" onPress={onPost} loading={postGr.isPending} />
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  badgeRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  actions: { gap: spacing.sm, marginTop: spacing.lg, marginBottom: spacing['2xl'] },
});
