import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CustomerPicker } from '@/components/CustomerPicker';
import { DateField } from '@/components/DateField';
import { EarlierSavePanel } from '@/components/EarlierSavePanel';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { SaveFooter } from '@/components/SaveFooter';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useLinePrices } from '@/hooks/use-line-prices';
import { useCreateQuotation, type Quotation, type QuotationBody } from '@/hooks/use-quotations';
import { DetailField } from '@/components/DetailField';
import { useCustomer } from '@/hooks/use-master-data';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { pickedCustomer, type PickedCustomer } from '@/lib/customer-choice';
import { orderItems, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { defaultShopId } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

type QuotePreview = { lines: { lineNo: number; description: string | null; productCode: string | null; quantity: string; unitPrice: string; lineValue: string }[]; totals: { totalValue: string } };

/** `key` and `unconfirmed`: a draft an earlier version of the app kept, the second after a save got no answer. */
type Draft = {
  key?: string;
  unconfirmed?: boolean;
  /** The customer's shop: the server takes a quote's shop from its customer. */
  shopId: string;
  customer: PickedCustomer | null;
  quoteDate: string;
  validUntil: string;
  lines: SaleLineDraft[];
};

const freshDraft = (shopId: string): Draft => ({ shopId, customer: null, quoteDate: localDateString(), validUntil: '', lines: [] });

/** Sales › New price quote: products in, the server's prices and total out, saved once as a draft. */
export default function NewQuotationScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ customerId?: string }>();
  const online = useIsOnline();
  const queryClient = useQueryClient();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [draft, setDraft] = useState<Draft>(() => freshDraft(defaultShopId(user)));
  const lineSeq = useRef(0);
  const create = useCreateQuotation();

  const save = useSaveOnce<{ request: QuotationBody; shown: Draft }, Quotation>({
    form: 'quotation-new',
    send: (body, key) => create.mutateAsync({ key, body: body.request }),
    onSaved: async (saved, screenOpen) => {
      // Found by asking: the lists have not heard of it yet.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      await drafts.clear();
      setDraft((d) => freshDraft(d.shopId));
      showToast(saved.via === 'send' ? `Quote ${saved.result.quoteNumber} saved as a draft` : 'Quote saved as a draft');
      if (screenOpen()) router.replace(`/quotations/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  const set = (patch: Partial<Draft>) => {
    save.clearRefusal();
    setDraft((d) => ({ ...d, ...patch }));
  };
  useSoleShop(shops, draft.shopId, (shopId) => set({ shopId }));

  const drafts = useFormDraft<Draft>({
    key: draftKey('quotation-new', user),
    value: draft,
    isEmpty: (d) => !d.customer && d.lines.length === 0,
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

  const choose = (customer: PickedCustomer) => set({ customer, ...(customer.shopId ? { shopId: customer.shopId } : {}) });

  // Opened from a customer's page: that customer, unless a draft was restored.
  const linked = useCustomer(params.customerId ?? '');
  useEffect(() => {
    if (!drafts.ready || drafts.restored || draft.customer || save.locked || !linked.data) return;
    choose(pickedCustomer(linked.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.ready, drafts.restored, save.locked, linked.data]);

  // A line with no typed price is priced by the server for this customer (price lists).
  const priced = useLinePrices({ customerId: draft.customer?.id, shopId: draft.shopId || undefined, date: draft.quoteDate, lines: draft.lines });
  const items = orderItems(priced.lines);
  const body: QuotationBody | null =
    priced.ready && draft.customer && items.items
      ? { customerId: draft.customer.id, quoteDate: draft.quoteDate, ...(draft.validUntil ? { validUntil: draft.validUntil } : {}), items: items.items.map(({ discountAmount: _d, ...item }) => item) }
      : null;
  const preview = useDocumentPreview<QuotePreview>('/sales-quotations/preview', body);
  const current = body !== null && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const editable = !save.locked && !draft.unconfirmed;

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make price quotes in this workspace." />
      </Screen>
    );
  }

  function confirmSave() {
    if (!body || !preview.data || !draft.customer) return;
    Alert.alert('Save quote?', `${formatMoney(Number(preview.data.totals.totalValue))} for ${draft.customer.customerName}, as a draft to send.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: () => void save.submit({ request: body, shown: draft }) },
    ]);
  }

  const startOver = async () => {
    await drafts.clear();
    setDraft((d) => freshDraft(d.shopId));
  };

  /** A save an earlier version sent turns out to be there: the form was it. */
  function earlierFound(id: string): void {
    void drafts.clear();
    setDraft((d) => freshDraft(d.shopId));
    void queryClient.invalidateQueries();
    router.replace(`/quotations/${id}` as Href);
  }

  const reason = !online
    ? 'You’re offline. The quote is kept on this phone until you’re connected.'
    : !draft.customer
      ? 'Choose the customer.'
      : !priced.ready
        ? (priced.problem ?? 'Getting the prices…')
        : items.problem
          ? items.problem
          : preview.isError
            ? getApiErrorMessage(preview.error)
            : !current
              ? 'Working out the totals…'
              : null;

  return (
    <Screen
      footer={
        draft.unconfirmed ? (
          <EarlierSavePanel
            oldKey={draft.key}
            what="quote"
            onFound={(_kind, id) => earlierFound(id)}
            onRelease={() => set({ unconfirmed: false, key: undefined })}
          />
        ) : (
          <SaveFooter save={save} what="quote" label="Save quote" onSave={confirmSave} reason={reason} wrong={Boolean(preview.isError || priced.problem)} disabled={!drafts.ready} onStartOver={startOver} onKeep={() => setDraft((d) => ({ ...d, key: undefined }))} />
        )
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Subtitle>Customer</Subtitle>
        {draft.customer ? (
          <Card>
            <Text style={styles.name}>{draft.customer.customerName}</Text>
            <Muted>{[draft.customer.customerCode, draft.customer.shopName].filter(Boolean).join(' · ')}</Muted>
            {editable ? <Button label="Change customer" variant="secondary" size="sm" onPress={() => set({ customer: null })} /> : null}
          </Card>
        ) : editable ? (
          <CustomerPicker onPick={(c) => choose(pickedCustomer(c))} />
        ) : null}

        <DateField label="Quote date" value={draft.quoteDate} onChange={(quoteDate) => editable && set({ quoteDate })} />
        <DateField label="Valid until" value={draft.validUntil} onChange={(validUntil) => editable && set({ validUntil })} placeholder="Optional" />

        <SaleLinesEditor
          lines={draft.lines}
          onChange={(lines) => set({ lines })}
          shopId={draft.shopId || undefined}
          editable={editable}
          freeLines={false}
          discounts={false}
          rates={priced.rates}
          newKey={() => `free-${Date.now()}-${(lineSeq.current += 1)}`}
        />

        {preview.data && body ? (
          <>
            <Subtitle>Total</Subtitle>
            <Card style={!current ? styles.stale : undefined}>
              {preview.data.lines.map((line) => (
                <DetailField key={line.lineNo} label={`${line.productCode ?? ''} ${line.description ?? ''} · ${Number(line.quantity)} × ${formatMoney(Number(line.unitPrice))}`} value={formatMoney(Number(line.lineValue))} />
              ))}
              <DetailField label="Total (before GST)" value={formatMoney(Number(preview.data.totals.totalValue))} />
              <Muted>Prices from the server. Quotes are before GST.</Muted>
            </Card>
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  stale: { opacity: 0.6 },
});
