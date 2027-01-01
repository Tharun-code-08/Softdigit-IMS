import { Alert, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, useLocalSearchParams, type Href } from 'expo-router';
import { confirmAlert, confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HandBackForm } from '@/components/HandBackForm';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { showToast } from '@/components/Toast';
import { Button, Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { useCancelCustomerReturn, useCustomerReturn, usePostCustomerReturn } from '@/hooks/use-customer-returns';
import { useShops } from '@/hooks/use-shops';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { NOT_KNOWN_WORDS, settleAction } from '@/lib/action-outcome';
import { getApiErrorMessage } from '@/lib/api-error';
import { canOfferHandBack } from '@/lib/bill-return';
import { formatCurrency, formatDate } from '@/lib/format';
import { hasPermission } from '@/lib/permissions';
import { methodLabel } from '@/lib/pos/till';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

export default function CustomerReturnDetailScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const user = useAuthStore((s) => s.user);
  const query = useCustomerReturn(id);
  const post = usePostCustomerReturn();
  const cancel = useCancelCustomerReturn();
  const shops = useShops();
  const ret = query.data;
  const readOnly = useReadOnlyPlan();
  const canWrite = !readOnly && hasPermission(user, 'shop:write');

  const statusNow = async () => (await query.refetch()).data?.status;

  function onPost() {
    if (!ret) return;
    confirmAlert(
      'Post return',
      'This records the return, puts goods marked "Back to stock" into stock and credits the customer. It cannot be undone. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Post',
          onPress: async () => {
            try {
              await post.mutateAsync(ret.id);
              showToast('Return posted.');
            } catch (err) {
              const end = await settleAction(err, async () => (await statusNow()) === 'POSTED');
              if (end === 'done') showToast('Return posted.');
              else if (end === 'unknown') Alert.alert('Not known yet', NOT_KNOWN_WORDS);
              else Alert.alert('Not posted', getApiErrorMessage(err, 'Could not post this return.'));
            }
          },
        },
      ],
    );
  }

  async function onCancel() {
    if (!ret) return;
    const yes = await confirmAction({
      title: 'Cancel this draft?',
      message: 'Nothing has been credited yet. The goods can be returned again from the bill.',
      confirmLabel: 'Cancel the draft',
      cancelLabel: 'Keep it',
      tone: 'danger',
    });
    if (!yes) return;
    try {
      await cancel.mutateAsync(ret.id);
      showToast('Draft cancelled.');
    } catch (err) {
      const end = await settleAction(err, async () => (await statusNow()) === 'CANCELLED');
      if (end === 'done') showToast('Draft cancelled.');
      else if (end === 'unknown') Alert.alert('Not known yet', NOT_KNOWN_WORDS);
      else Alert.alert('Not cancelled', getApiErrorMessage(err, 'Could not cancel this return.'));
    }
  }

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : !ret ? (
          <ErrorState message={getApiErrorMessage(query.error, 'Could not load this return.')} onRetry={() => query.refetch()} />
        ) : (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
          >
            <Title>{ret.returnNumber}</Title>
            <StatusBadge status={ret.status} />

            <Card>
              <DetailField label="Date" value={formatDate(ret.returnDate)} />
              <DetailField label="Shop" value={shops.data?.find((s) => s.id === ret.shopId)?.shopName ?? '—'} />
              <DetailField label="Return value" value={formatCurrency(ret.totalValue)} />
              {ret.reason ? <DetailField label="Reason" value={ret.reason} /> : null}
              {ret.postedAt ? <DetailField label="Posted" value={formatDate(ret.postedAt)} /> : null}
              {ret.noGstReversed ? <Muted>No GST is reversed on this return.</Muted> : null}
            </Card>

            {ret.invoice ? (
              <>
                <Subtitle>Bill</Subtitle>
                <Link href={`/invoices/${ret.invoice.id}` as Href} asChild>
                  <ListRow title={ret.invoice.invoiceNumber} subtitle="The bill these goods were sold on" />
                </Link>
              </>
            ) : null}

            {ret.customer ? (
              <>
                <Subtitle>Customer</Subtitle>
                <Link href={`/customers/${ret.customer.id}` as Href} asChild>
                  <ListRow title={ret.customer.customerName} subtitle={ret.customer.customerCode ?? ''} />
                </Link>
              </>
            ) : null}

            <Subtitle>{`Items (${ret.items.length})`}</Subtitle>
            <Card>
              {ret.items.map((item, index) => (
                <View key={item.id} style={[styles.line, index > 0 && styles.divider]}>
                  <View style={styles.lineText}>
                    <Text style={styles.lineTitle}>{[item.productCode, item.description].filter(Boolean).join(' — ') || 'Item'}</Text>
                    <Muted>{`${item.quantity} ${item.uom} × ${formatCurrency(item.unitPrice)} · ${item.condition === 'DAMAGED' ? 'Damaged' : 'Back to stock'}`}</Muted>
                  </View>
                  <Text style={styles.lineTitle}>{formatCurrency(item.lineValue)}</Text>
                </View>
              ))}
            </Card>

            {ret.creditNote ? (
              <>
                <Subtitle>Credit</Subtitle>
                <Link href={`/credit-notes/${ret.creditNote.id}` as Href} asChild>
                  <ListRow title={`${ret.creditNote.creditNumber} · ${formatCurrency(ret.creditNote.amount)}`} subtitle="Open the credit note" />
                </Link>
                <Card>
                  <DetailField label="Settled on invoices" value={formatCurrency(ret.setAgainstBills)} />
                  {ret.handedBack > 0 ? <DetailField label="Handed back" value={formatCurrency(ret.handedBack)} /> : null}
                  <DetailField label="Still to use" value={formatCurrency(Math.max(0, ret.creditNote.amount - ret.creditNote.appliedAmt))} />
                </Card>
              </>
            ) : null}

            {ret.refunds.length ? (
              <>
                <Subtitle>Money handed back</Subtitle>
                <Card>
                  {ret.refunds.map((refund) => (
                    <DetailField key={refund.id} label={`${formatDate(refund.refundDate)} · ${methodLabel(refund.method)}`} value={formatCurrency(refund.amount)} />
                  ))}
                </Card>
              </>
            ) : null}

            {canWrite && canOfferHandBack(ret.status, ret.canHandBack) ? (
              <HandBackForm returnId={ret.id} shopId={ret.shopId} most={ret.canHandBack} />
            ) : null}

            {ret.status === 'DRAFT' && canWrite ? (
              <View style={styles.actions}>
                <Button label="Post return" onPress={onPost} loading={post.isPending} disabled={cancel.isPending} />
                <Button label="Cancel draft" variant="ghost" onPress={() => void onCancel()} loading={cancel.isPending} disabled={post.isPending} />
              </View>
            ) : null}
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.md, paddingVertical: spacing.sm },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  lineText: { flex: 1, gap: 2 },
  lineTitle: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  actions: { gap: spacing.sm, marginTop: spacing.sm },
});
