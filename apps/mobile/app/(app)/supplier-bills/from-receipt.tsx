import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DateField } from '@/components/DateField';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { SupplierPicker } from '@/components/SupplierPicker';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { useDocumentPreview, type ServerLine, type ServerTotals } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useGoodsReceipt } from '@/hooks/use-goods-receipts';
import { useCreateReceiptBill, type ReceiptBillBody } from '@/hooks/use-supplier-bills';
import { getApiErrorMessage } from '@/lib/api-error';
import { receiptBillLines } from '@/lib/documents/bill-lines';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { useIsOnline } from '@/lib/network';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/** POST /supplier-bills/from-gr/:id/preview: the bill as it would be made from the receipt. */
type ReceiptBillPreview = {
  grNumber: string;
  supplier: { id: string; supplierName: string };
  currency: string | null;
  receiptValue: string;
  taxableInBase: string;
  varianceAmount: string;
  /** Over the allowance: the server refuses the bill, with this message. */
  overBilling: { message: string } | null;
  lines: (ServerLine & { grItemId: string; receiptRate?: string; productCode?: string | null })[];
  totals: ServerTotals;
  reverseCharge: boolean;
  tds: { sectionCode: string; rate: string; amount: string } | null;
  payable: string;
  reverseChargeTax: string;
  blockedTax: string;
};

type Draft = {
  supplier: { id: string; supplierName: string } | null;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  /** The supplier's price per receipt line, where it differs from the receipt (empty: the receipt's rate). */
  prices: Record<string, string>;
  key: string;
  unconfirmed: boolean;
};

const freshDraft = (): Draft => ({ supplier: null, supplierInvoiceNumber: '', supplierInvoiceDate: '', prices: {}, key: newDocumentKey('grbill'), unconfirmed: false });

/**
 * Bill a posted goods receipt (mobile 2.4, Q4): its lines at the receipt's rates, or at the supplier's own prices
 * where their invoice differs. The server works out GST, TDS and the difference from the receipt, and refuses a bill
 * over the allowance.
 */
export default function BillFromReceiptScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ grId?: string }>();
  const grId = params.grId ?? '';
  const online = useIsOnline();
  const grQuery = useGoodsReceipt(grId);
  const gr = grQuery.data;
  const [draft, setDraft] = useState<Draft>(freshDraft);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const create = useCreateReceiptBill();

  const drafts = useFormDraft<Draft>({
    key: grId ? draftKey(`receipt-bill:${grId}`, user?.id) : null,
    value: draft,
    isEmpty: (d) => !d.supplier && !d.supplierInvoiceNumber.trim() && Object.values(d.prices).every((p) => !p.trim()),
    restore: (d) => setDraft(d),
  });

  const labels = Object.fromEntries((gr?.items ?? []).map((i) => [i.id, i.product.productCode]));
  const priced = receiptBillLines(draft.prices, labels);
  const body: ReceiptBillBody | null =
    gr && priced.lines
      ? {
          ...(draft.supplier ? { supplierId: draft.supplier.id } : {}),
          ...(draft.supplierInvoiceNumber.trim() ? { supplierInvoiceNumber: draft.supplierInvoiceNumber.trim() } : {}),
          ...(draft.supplierInvoiceDate ? { supplierInvoiceDate: draft.supplierInvoiceDate } : {}),
          ...(priced.lines.length ? { lines: priced.lines } : {}),
        }
      : null;
  const preview = useDocumentPreview<ReceiptBillPreview>(`/supplier-bills/from-gr/${grId}/preview`, grId ? body : null);
  const current = body !== null && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const editable = !draft.unconfirmed && !create.isPending;
  // The receipt's supplier name matched no supplier: the person picks the supplier.
  const needsSupplier = !draft.supplier && preview.isError && /not found|supplierId/i.test(getApiErrorMessage(preview.error));

  if (!canMakeBills(user)) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t record supplier bills in this workspace." />
      </Screen>
    );
  }
  if (grQuery.isLoading) return <Screen><DetailSkeleton /></Screen>;
  if (grQuery.isError || !gr) return <Screen><ErrorState message="Could not load the goods receipt." onRetry={() => grQuery.refetch()} /></Screen>;

  async function save() {
    if (!body) return;
    if (!online) {
      Alert.alert('You’re offline', 'Bills are saved only while connected. This one is kept on your phone.');
      return;
    }
    try {
      const bill = await create.mutateAsync({ key: draft.key, grId, body });
      await drafts.clear();
      setDraft(freshDraft());
      showToast(`Bill ${bill.billNumber} saved`);
      router.replace(`/supplier-bills/${bill.id}` as Href);
    } catch (error) {
      if (saveOutcome(error) === 'refused') {
        set({ unconfirmed: false });
        Alert.alert('Not saved', getApiErrorMessage(error));
      } else {
        set({ unconfirmed: true });
        Alert.alert('Not confirmed', 'We couldn’t confirm the bill was saved. Tap Save again to check: it won’t be saved twice.');
      }
    }
  }

  function confirmSave() {
    if (!preview.data) return;
    if (draft.unconfirmed) return void save();
    Alert.alert('Save bill?', `${preview.data.supplier.supplierName}: ${formatMoney(Number(preview.data.totals.totalValue), preview.data.currency)} for ${gr?.grNumber}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: () => void save() },
    ]);
  }

  const over = preview.data?.overBilling?.message ?? null;
  const problem = !online
    ? 'You’re offline. The bill is kept on this phone until you’re connected.'
    : priced.problem
      ? priced.problem
      : needsSupplier
        ? 'No supplier matches the name on this receipt: choose the supplier.'
        : preview.isError
          ? getApiErrorMessage(preview.error)
          : over
            ? `${over}. Check the prices, or record it on the website.`
            : !current
              ? 'Working out the bill…'
              : null;

  const p = preview.data;
  const variance = p ? Number(p.varianceAmount) : 0;

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {draft.unconfirmed ? (
            <Card style={styles.warning}>
              <Text style={styles.warningTitle}>Save not confirmed</Text>
              <Muted>The last save got no answer, so the bill may already exist. Save again to check: the server returns it instead of making a second one.</Muted>
            </Card>
          ) : null}

          <Card>
            <Text style={styles.name}>{gr.grNumber}</Text>
            <Muted>{`${gr.supplierName} · received ${formatMoney(gr.totalValue)}`}</Muted>
          </Card>

          {draft.supplier ? (
            <Card>
              <Text style={styles.name}>{draft.supplier.supplierName}</Text>
              {editable ? <Button label="Change supplier" variant="secondary" size="sm" onPress={() => set({ supplier: null })} /> : null}
            </Card>
          ) : needsSupplier ? (
            <>
              <Subtitle>Supplier</Subtitle>
              <SupplierPicker onPick={(s) => set({ supplier: { id: s.id, supplierName: s.supplierName } })} />
            </>
          ) : null}

          <Input label="Supplier’s invoice number" value={draft.supplierInvoiceNumber} editable={editable} onChangeText={(v) => set({ supplierInvoiceNumber: v })} placeholder="As printed on their bill" autoCapitalize="characters" />
          <DateField label="Supplier’s invoice date" value={draft.supplierInvoiceDate} onChange={(v) => editable && set({ supplierInvoiceDate: v })} placeholder="Optional" />

          <Subtitle>Supplier’s prices</Subtitle>
          <Muted>Leave a price empty to bill it at the receipt’s rate.</Muted>
          {gr.items.map((item) => (
            <Card key={item.id}>
              <Text style={styles.name}>{`${item.product.productCode} — ${item.product.description}`}</Text>
              <Muted>{`${item.quantity} ${item.uom} received at ${formatMoney(item.purchaseRate)}`}</Muted>
              <Input
                label="Supplier’s price"
                keyboardType="decimal-pad"
                value={draft.prices[item.id] ?? ''}
                editable={editable}
                placeholder={String(item.purchaseRate)}
                onChangeText={(v) => set({ prices: { ...draft.prices, [item.id]: v } })}
                accessibilityLabel={`Supplier’s price for ${item.product.productCode}`}
              />
            </Card>
          ))}

          {p && body ? (
            <>
              <Subtitle>Bill</Subtitle>
              <ServerTotalsCard
                currency={p.currency}
                lines={p.lines.map((l) => ({ ...l, description: l.description ?? l.productCode ?? null }))}
                totals={p.totals}
                stale={!current}
                extra={[
                  ...(p.tds ? [{ label: `TDS deducted (${p.tds.sectionCode}, ${Number(p.tds.rate)}%)`, value: p.tds.amount }] : []),
                  { label: 'You pay the supplier', value: p.payable },
                  ...(p.reverseCharge ? [{ label: 'GST you pay the government', value: p.reverseChargeTax }] : []),
                  ...(Number(p.blockedTax) > 0 ? [{ label: 'GST you cannot claim back', value: p.blockedTax }] : []),
                ]}
              />
              <Card>
                <DetailField label="Received (before GST)" value={formatMoney(Number(p.receiptValue))} />
                <DetailField label="Billed (before GST)" value={formatMoney(Number(p.taxableInBase))} />
                <DetailField label={variance > 0 ? 'Billed above the receipt' : variance < 0 ? 'Billed below the receipt' : 'Difference'} value={formatMoney(Math.abs(variance))} />
              </Card>
            </>
          ) : null}

          <View style={styles.save}>
            {problem ? <Muted style={preview.isError || over ? styles.problem : undefined}>{problem}</Muted> : null}
            <Button label={draft.unconfirmed ? 'Save again' : 'Save bill'} onPress={confirmSave} loading={create.isPending} disabled={!!problem || create.isPending} />
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  warning: { borderColor: colors.warning, borderWidth: 1 },
  warningTitle: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text, marginBottom: spacing.xs },
  problem: { color: colors.danger },
  save: { marginTop: spacing.lg, marginBottom: spacing.xl, gap: spacing.sm },
});
