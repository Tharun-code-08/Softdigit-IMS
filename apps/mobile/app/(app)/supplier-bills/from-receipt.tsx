import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { EarlierSavePanel } from '@/components/EarlierSavePanel';
import { DateField } from '@/components/DateField';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { SupplierPicker } from '@/components/SupplierPicker';
import { showToast } from '@/components/Toast';
import { SaveFooter } from '@/components/SaveFooter';
import { Button, Card, EmptyState, Input, Muted, Screen, Subtitle } from '@/components/ui';
import { useDocumentPreview, type ServerLine, type ServerTotals } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useGoodsReceipt } from '@/hooks/use-goods-receipts';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useCreateReceiptBill, type ReceiptBillBody, type SupplierBill } from '@/hooks/use-supplier-bills';
import { getApiErrorMessage } from '@/lib/api-error';
import { receiptBillLines } from '@/lib/documents/bill-lines';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { useIsOnline } from '@/lib/network';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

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

/** `key` and `unconfirmed`: a draft an earlier version of the app kept, the second after a save got no answer. */
type Draft = {
  key?: string;
  unconfirmed?: boolean;
  supplier: { id: string; supplierName: string } | null;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  /** The supplier's price per receipt line, where it differs from the receipt (empty: the receipt's rate). */
  prices: Record<string, string>;
};

const freshDraft = (): Draft => ({ supplier: null, supplierInvoiceNumber: '', supplierInvoiceDate: '', prices: {} });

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
  const create = useCreateReceiptBill();
  const queryClient = useQueryClient();
  const save = useSaveOnce<{ request: ReceiptBillBody; shown: Draft }, SupplierBill>({
    form: grId ? `receipt-bill:${grId}` : null,
    send: (body, key) => create.mutateAsync({ key, grId, body: body.request }),
    onSaved: async (saved, screenOpen) => {
      // Found by asking: this opens the bill the first try made.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      await drafts.clear();
      setDraft(freshDraft());
      showToast(saved.via === 'send' ? `Bill ${saved.result.billNumber} saved` : 'Bill saved');
      if (screenOpen()) router.replace(`/supplier-bills/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });
  const set = (patch: Partial<Draft>) => {
    save.clearRefusal();
    setDraft((d) => ({ ...d, ...patch }));
  };

  const drafts = useFormDraft<Draft>({
    key: grId ? draftKey(`receipt-bill:${grId}`, user) : null,
    value: draft,
    isEmpty: (d) => !d.supplier && !d.supplierInvoiceNumber.trim() && Object.values(d.prices).every((p) => !p.trim()),
    restore: (d) => {
      setDraft(d);
      // A key that may hold an earlier version's save is only asked about, never sent again.
      if (!d.unconfirmed) save.adoptKey(d.key);
    },
  });

  // A save from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (save.unknown) setDraft(save.unknown.body.shown);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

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
  const editable = !save.locked && !draft.unconfirmed;
  // The receipt's supplier name matched no supplier: the person picks the supplier.
  const needsSupplier = !draft.supplier && preview.isError && /not found|supplierId/i.test(getApiErrorMessage(preview.error));

  if (!canMakeBills(user)) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t record supplier bills in this workspace." />
      </Screen>
    );
  }
  const startOver = async () => {
    await drafts.clear();
    setDraft(freshDraft());
  };

  if (grQuery.isLoading && !save.unknown) return <Screen><DetailSkeleton /></Screen>;
  if (!gr) {
    // An unfinished save keeps its way out even when the receipt cannot be loaded.
    return (
      <Screen footer={save.unknown ? <SaveFooter save={save} what="bill" label="Save bill" onSave={() => undefined} onStartOver={startOver} onKeep={() => setDraft((d) => ({ ...d, key: undefined }))} /> : undefined}>
        <ErrorState message="Could not load the goods receipt." onRetry={() => grQuery.refetch()} />
      </Screen>
    );
  }

  function confirmSave() {
    if (!body || !preview.data) return;
    Alert.alert('Save bill?', `${preview.data.supplier.supplierName}: ${formatMoney(Number(preview.data.totals.totalValue), preview.data.currency)} for ${gr?.grNumber}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: () => void save.submit({ request: body, shown: draft }) },
    ]);
  }

  /** A save an earlier version sent turns out to be there: the form was it. */
  function earlierFound(id: string): void {
    void drafts.clear();
    setDraft(freshDraft());
    void queryClient.invalidateQueries();
    router.replace(`/supplier-bills/${id}` as Href);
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
    <Screen
      footer={
        draft.unconfirmed ? (
          <EarlierSavePanel
            oldKey={draft.key}
            what="bill"
            onFound={(_kind, id) => earlierFound(id)}
            onRelease={() => set({ unconfirmed: false, key: undefined })}
          />
        ) : (
          <SaveFooter save={save} what="bill" label="Save bill" onSave={confirmSave} reason={problem} wrong={Boolean(preview.isError || over)} disabled={!drafts.ready} onStartOver={startOver} onKeep={() => setDraft((d) => ({ ...d, key: undefined }))} />
        )
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Card>
          <Text style={styles.name}>{gr.grNumber}</Text>
          <Muted>{`${gr.supplierName} · received ${formatMoney(gr.totalValue)}`}</Muted>
        </Card>

        {draft.supplier ? (
          <Card>
            <Text style={styles.name}>{draft.supplier.supplierName}</Text>
            {editable ? <Button label="Change supplier" variant="secondary" size="sm" onPress={() => set({ supplier: null })} /> : null}
          </Card>
        ) : needsSupplier && editable ? (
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
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
});
