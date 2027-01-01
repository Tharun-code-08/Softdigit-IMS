import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DateField } from '@/components/DateField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { EarlierSavePanel } from '@/components/EarlierSavePanel';
import { ErrorState } from '@/components/ErrorState';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { SaveFooter } from '@/components/SaveFooter';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { showToast } from '@/components/Toast';
import { Card, EmptyState, Input, ListRow, Muted, Screen, Subtitle } from '@/components/ui';
import { useCreateCreditNote, type CreditNote, type CreditNoteBody, type CreditNotePreview } from '@/hooks/use-credit-notes';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { invoiceBalance, invoiceLines, useInvoice } from '@/hooks/use-master-data';
import { useSaveOnce } from '@/hooks/use-save-once';
import { getApiErrorMessage } from '@/lib/api-error';
import { lineFromInvoice, saleItems, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { useIsOnline } from '@/lib/network';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

/** `key` and `unconfirmed`: a draft an earlier version of the app kept after a save got no answer. */
type Draft = { reason: string; creditDate: string; lines: SaleLineDraft[]; key?: string; unconfirmed?: boolean };
const freshDraft = (): Draft => ({ reason: '', creditDate: localDateString(), lines: [] });

/**
 * Give credit on an invoice (mobile 2.4, Q2): a price adjustment, a discount after the sale or a correction. Lines are
 * picked from the invoice (at its GST rates) or added without a product; the server works out the GST, what settles
 * the invoice and what stays as credit. Goods coming back are a return, not this.
 */
export default function GiveCreditScreen() {
  const user = useAuthStore((s) => s.user);
  const params = useLocalSearchParams<{ invoiceId?: string }>();
  const invoiceId = params.invoiceId ?? '';
  const online = useIsOnline();
  const invoiceQuery = useInvoice(invoiceId);
  const invoice = invoiceQuery.data;
  const [draft, setDraft] = useState<Draft>(freshDraft);
  const lineSeq = useRef(0);
  const create = useCreateCreditNote();
  const queryClient = useQueryClient();

  const save = useSaveOnce<{ request: CreditNoteBody; shown: Draft }, CreditNote>({
    form: invoiceId ? `credit-note:${invoiceId}` : null,
    send: (body, key) => create.mutateAsync({ key, body: body.request }),
    onSaved: async (saved, screenOpen) => {
      // Found by asking: the lists have not heard of it yet.
      if (saved.via === 'check') void queryClient.invalidateQueries();
      await drafts.clear();
      setDraft(freshDraft());
      showToast(saved.via === 'send' ? `Credit note ${saved.result.creditNumber} saved` : 'Credit note saved');
      if (screenOpen()) router.replace(`/credit-notes/${saved.via === 'send' ? saved.result.id : saved.id}` as Href);
    },
  });
  const set = (patch: Partial<Draft>) => {
    save.clearRefusal();
    setDraft((d) => ({ ...d, ...patch }));
  };

  const drafts = useFormDraft<Draft>({
    key: invoiceId ? draftKey(`credit-note:${invoiceId}`, user) : null,
    value: draft,
    isEmpty: (d) => d.lines.length === 0 && !d.reason.trim(),
    restore: (d) => {
      setDraft(d);
      if (!d.unconfirmed) save.adoptKey(d.key);
    },
  });

  // A save from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (save.unknown) setDraft(save.unknown.body.shown);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  const items = saleItems(draft.lines);
  const reason = draft.reason.trim();
  const body: CreditNoteBody | null =
    invoice?.customer && reason.length >= 3 && items.items
      ? { customerId: invoice.customer.id, invoiceId, creditDate: draft.creditDate, reason, items: items.items }
      : null;
  const preview = useDocumentPreview<CreditNotePreview>('/credit-notes/preview', body);
  const current = body !== null && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const editable = !save.locked && !draft.unconfirmed;
  const added = useMemo(() => new Set(draft.lines.map((l) => l.key)), [draft.lines]);

  if (!canMakeBills(user)) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t give credit in this workspace." />
      </Screen>
    );
  }
  if (invoiceQuery.isLoading) return <Screen><DetailSkeleton /></Screen>;
  if (invoiceQuery.isError || !invoice) return <Screen><ErrorState message="Could not load the invoice." onRetry={() => invoiceQuery.refetch()} /></Screen>;

  function confirmSave() {
    if (!body || !preview.data || !invoice) return;
    Alert.alert('Give this credit?', `${formatMoney(Number(preview.data.totals.totalValue))} credit on ${invoice.invoiceNumber} for ${invoice.customer?.customerName ?? 'the customer'}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: () => void save.submit({ request: body, shown: draft }) },
    ]);
  }

  const startOver = async () => {
    await drafts.clear();
    setDraft(freshDraft());
  };

  const problem = !online
    ? 'You’re offline. The credit note is kept on this phone until you’re connected.'
    : reason.length < 3
      ? 'Say why the credit is given.'
      : items.problem
        ? items.problem === 'Add at least one line.'
          ? 'Pick a line from the invoice, or add one.'
          : items.problem
        : preview.isError
          ? getApiErrorMessage(preview.error)
          : !current
            ? 'Working out the credit…'
            : null;

  return (
    <Screen
      footer={
        draft.unconfirmed ? (
          <EarlierSavePanel
            oldKey={draft.key}
            what="credit note"
            onFound={(_kind, id) => {
              void drafts.clear();
              setDraft(freshDraft());
              void queryClient.invalidateQueries();
              router.replace(`/credit-notes/${id}` as Href);
            }}
            onRelease={() => set({ unconfirmed: false, key: undefined })}
          />
        ) : (
          <SaveFooter save={save} what="credit note" label="Save credit note" onSave={confirmSave} reason={problem} wrong={Boolean(preview.isError)} disabled={!drafts.ready} onStartOver={startOver} onKeep={() => setDraft((d) => ({ ...d, key: undefined }))} />
        )
      }
    >
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Card>
          <Text style={styles.name}>{invoice.invoiceNumber}</Text>
          <Muted>{`${invoice.customer?.customerName ?? ''} · still owed ${formatMoney(invoiceBalance(invoice), invoice.currency)}`}</Muted>
        </Card>

        <Input label="Why the credit is given" value={draft.reason} editable={editable} onChangeText={(r) => set({ reason: r })} placeholder="e.g. Price agreed lower after delivery" maxLength={300} />
        <DateField label="Credit date" value={draft.creditDate} onChange={(creditDate) => editable && set({ creditDate })} />

        {editable && invoiceLines(invoice).length ? (
          <>
            <Subtitle>From the invoice</Subtitle>
            {invoiceLines(invoice).map((line) => {
              const key = `inv-${line.lineNo}`;
              return (
                <ListRow
                  key={key}
                  title={line.description}
                  subtitle={`${line.quantity} ${line.uom} × ${formatMoney(line.unitPrice, invoice.currency)} · GST ${line.gstRate}%`}
                  right={<Muted>{added.has(key) ? 'Added' : 'Credit'}</Muted>}
                  onPress={added.has(key) ? undefined : () => set({ lines: [...draft.lines, lineFromInvoice(line)] })}
                />
              );
            })}
            <Muted>Change the quantity or price to credit part of a line.</Muted>
          </>
        ) : null}

        <SaleLinesEditor
          title="Credited"
          lines={draft.lines}
          onChange={(lines) => set({ lines })}
          editable={editable}
          products={false}
          newKey={() => `free-${Date.now()}-${(lineSeq.current += 1)}`}
        />

        {preview.data && body ? (
          <>
            <Subtitle>Credit</Subtitle>
            <ServerTotalsCard
              lines={preview.data.lines}
              totals={preview.data.totals}
              placeOfSupply={preview.data.placeOfSupply}
              pricesIncludeTax={preview.data.pricesIncludeTax}
              extra={[
                ...(preview.data.appliesToInvoice !== null ? [{ label: `Settles ${invoice.invoiceNumber}`, value: preview.data.appliesToInvoice }] : []),
                ...(preview.data.leftAsCredit !== null && Number(preview.data.leftAsCredit) > 0 ? [{ label: 'Left as credit for another invoice', value: preview.data.leftAsCredit }] : []),
              ]}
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
