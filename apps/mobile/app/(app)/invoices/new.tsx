import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CustomerPicker } from '@/components/CustomerPicker';
import { DateField } from '@/components/DateField';
import { EarlierSavePanel } from '@/components/EarlierSavePanel';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { SaveFooter } from '@/components/SaveFooter';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { useCreateInvoice, type InvoiceBody, type InvoicePreview } from '@/hooks/use-invoice-create';
import { useCustomer } from '@/hooks/use-master-data';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { pickedCustomer, type PickedCustomer } from '@/lib/customer-choice';
import { saleItems, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { useIsOnline } from '@/lib/network';
import { canMakeBills } from '@/lib/permissions';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

/** `key` and `unconfirmed`: a draft an earlier version of the app kept, the second after a save got no answer. */
type Draft = {
  key?: string;
  unconfirmed?: boolean;
  shopId: string;
  customer: PickedCustomer | null;
  invoiceDate: string;
  lines: SaleLineDraft[];
};

type Made = { id: string; invoiceNumber: string };

const freshDraft = (shopId: string): Draft => ({ shopId, customer: null, invoiceDate: localDateString(), lines: [] });

/** Accounting › Bills › New invoice: lines in, the server's GST and totals out, saved once. */
export default function NewInvoiceScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ customerId?: string }>();
  const online = useIsOnline();
  const queryClient = useQueryClient();
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [draft, setDraft] = useState<Draft>(() => freshDraft(defaultShopId(user)));
  const lineSeq = useRef(0);
  const create = useCreateInvoice();

  const save = useSaveOnce<{ request: InvoiceBody; shown: Draft }, Made>({
    form: 'invoice-new',
    send: (body, key) => create.mutateAsync({ key, body: body.request }),
    onSaved: async (saved, screenOpen) => {
      // Found by asking: the lists have not heard of it yet.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      await drafts.clear();
      setDraft((d) => freshDraft(d.shopId));
      showToast(saved.via === 'send' ? `Invoice ${saved.result.invoiceNumber} saved` : 'Invoice saved');
      if (screenOpen()) router.replace(`/invoices/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });

  const set = (patch: Partial<Draft>) => {
    save.clearRefusal();
    setDraft((d) => ({ ...d, ...patch }));
  };
  useSoleShop(shops, draft.shopId, (shopId) => set({ shopId }));

  const drafts = useFormDraft<Draft>({
    key: draftKey('invoice-new', user),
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

  // Opened from a customer's page: that customer, unless a draft was restored.
  const linked = useCustomer(params.customerId ?? '');
  useEffect(() => {
    if (!drafts.ready || drafts.restored || draft.customer || save.locked || !linked.data) return;
    const customer = pickedCustomer(linked.data);
    set({ customer, ...(customer.shopId && !isShopOnlyUser(user) ? { shopId: customer.shopId } : {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafts.ready, drafts.restored, save.locked, linked.data]);

  const items = saleItems(draft.lines);
  const body: InvoiceBody | null =
    draft.shopId && draft.customer && items.items ? { shopId: draft.shopId, customerId: draft.customer.id, invoiceDate: draft.invoiceDate, items: items.items } : null;
  const preview = useDocumentPreview<InvoicePreview>('/invoices/preview', body);
  const current = body !== null && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const editable = !save.locked && !draft.unconfirmed;

  if (!canMakeBills(user)) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t make invoices in this workspace." />
      </Screen>
    );
  }

  function confirmSave() {
    if (!body || !preview.data || !draft.customer) return;
    Alert.alert('Save invoice?', `${formatMoney(Number(preview.data.totals.totalValue), preview.data.currency)} to ${draft.customer.customerName}.`, [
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
    router.replace(`/invoices/${id}` as Href);
  }

  const blocked = preview.data?.creditLimitWarning ?? null;
  const reason = !online
    ? 'You’re offline. The invoice is kept on this phone until you’re connected.'
    : !draft.customer
      ? 'Choose the customer.'
      : items.problem
        ? items.problem
        : preview.isError
          ? getApiErrorMessage(preview.error)
          : blocked
            ? `${blocked}. A credit controller can approve it on the website.`
            : !current
              ? 'Working out the totals…'
              : null;

  return (
    <Screen
      footer={
        draft.unconfirmed ? (
          <EarlierSavePanel
            oldKey={draft.key}
            what="invoice"
            onFound={(_kind, id) => earlierFound(id)}
            onRelease={() => set({ unconfirmed: false, key: undefined })}
          />
        ) : (
          <SaveFooter save={save} what="invoice" label="Save invoice" onSave={confirmSave} reason={reason} wrong={Boolean(blocked || preview.isError)} disabled={!drafts.ready} onStartOver={startOver} onKeep={() => setDraft((d) => ({ ...d, key: undefined }))} />
        )
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {shops.length > 1 ? (
          <>
            <Subtitle>Shop</Subtitle>
            <ShopChips shops={shops} value={draft.shopId} onChange={(shopId) => set({ shopId })} disabled={isShopOnlyUser(user) || !editable || Boolean(draft.customer?.shopId)} />
          </>
        ) : null}

        <Subtitle>Customer</Subtitle>
        {draft.customer ? (
          <Card>
            <Text style={styles.name}>{draft.customer.customerName}</Text>
            <Muted>{[draft.customer.customerCode, draft.customer.shopName].filter(Boolean).join(' · ')}</Muted>
            {editable ? <Button label="Change customer" variant="secondary" size="sm" onPress={() => set({ customer: null })} /> : null}
          </Card>
        ) : editable ? (
          <CustomerPicker
            onPick={(c) => {
              const customer = pickedCustomer(c);
              set({ customer, ...(customer.shopId && !isShopOnlyUser(user) ? { shopId: customer.shopId } : {}) });
            }}
          />
        ) : null}

        <DateField label="Invoice date" value={draft.invoiceDate} onChange={(invoiceDate) => editable && set({ invoiceDate })} />

        <SaleLinesEditor
          lines={draft.lines}
          onChange={(lines) => set({ lines })}
          shopId={draft.shopId || undefined}
          editable={editable}
          newKey={() => `free-${Date.now()}-${(lineSeq.current += 1)}`}
        />

        {preview.data && body ? (
          <>
            <Subtitle>Totals</Subtitle>
            <ServerTotalsCard
              lines={preview.data.lines}
              totals={preview.data.totals}
              placeOfSupply={preview.data.placeOfSupply}
              pricesIncludeTax={preview.data.pricesIncludeTax}
              currency={preview.data.currency}
              stale={!current}
            />
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
});
