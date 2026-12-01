import { useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DateField } from '@/components/DateField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { SaleLinesEditor } from '@/components/SaleLinesEditor';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, ListRow, Muted, Screen, Subtitle } from '@/components/ui';
import { useCreateCreditNote, type CreditNoteBody, type CreditNotePreview } from '@/hooks/use-credit-notes';
import { useDocumentPreview } from '@/hooks/use-document-preview';
import { useFormDraft } from '@/hooks/use-form-draft';
import { invoiceBalance, useInvoice } from '@/hooks/use-master-data';
import { getApiErrorMessage } from '@/lib/api-error';
import { lineFromInvoice, saleItems, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { newDocumentKey, saveOutcome } from '@/lib/documents/save-outcome';
import { draftKey } from '@/lib/form-draft';
import { formatMoney } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { useIsOnline } from '@/lib/network';
import { canMakeBills } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

type Draft = { reason: string; creditDate: string; lines: SaleLineDraft[]; key: string; unconfirmed: boolean };
const freshDraft = (): Draft => ({ reason: '', creditDate: localDateString(), lines: [], key: newDocumentKey('cn'), unconfirmed: false });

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
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const lineSeq = useRef(0);
  const create = useCreateCreditNote();

  const drafts = useFormDraft<Draft>({
    key: invoiceId ? draftKey(`credit-note:${invoiceId}`, user?.id) : null,
    value: draft,
    isEmpty: (d) => d.lines.length === 0 && !d.reason.trim(),
    restore: (d) => setDraft(d),
  });

  const items = saleItems(draft.lines);
  const reason = draft.reason.trim();
  const body: CreditNoteBody | null =
    invoice?.customer && reason.length >= 3 && items.items
      ? { customerId: invoice.customer.id, invoiceId, creditDate: draft.creditDate, reason, items: items.items }
      : null;
  const preview = useDocumentPreview<CreditNotePreview>('/credit-notes/preview', body);
  const current = body !== null && !preview.isPlaceholderData && !preview.isFetching && preview.isSuccess;
  const editable = !draft.unconfirmed && !create.isPending;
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

  async function save() {
    if (!body) return;
    if (!online) {
      Alert.alert('You’re offline', 'Credit notes are saved only while connected. This one is kept on your phone.');
      return;
    }
    try {
      const note = await create.mutateAsync({ key: draft.key, body });
      await drafts.clear();
      setDraft(freshDraft());
      showToast(`Credit note ${note.creditNumber} saved`);
      router.replace(`/credit-notes/${note.id}` as Href);
    } catch (error) {
      if (saveOutcome(error) === 'refused') {
        set({ unconfirmed: false });
        Alert.alert('Not saved', getApiErrorMessage(error));
      } else {
        set({ unconfirmed: true });
        Alert.alert('Not confirmed', 'We couldn’t confirm the credit note was saved. Tap Save again to check: it won’t be saved twice.');
      }
    }
  }

  function confirmSave() {
    if (!preview.data || !invoice) return;
    if (draft.unconfirmed) return void save();
    Alert.alert('Give this credit?', `${formatMoney(Number(preview.data.totals.totalValue))} credit on ${invoice.invoiceNumber} for ${invoice.customer?.customerName ?? 'the customer'}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: () => void save() },
    ]);
  }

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
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {draft.unconfirmed ? (
            <Card style={styles.warning}>
              <Text style={styles.warningTitle}>Save not confirmed</Text>
              <Muted>The last save got no answer, so the credit note may already exist. Save again to check: the server returns it instead of making a second one.</Muted>
            </Card>
          ) : null}

          <Card>
            <Text style={styles.name}>{invoice.invoiceNumber}</Text>
            <Muted>{`${invoice.customer?.customerName ?? ''} · still owed ${formatMoney(invoiceBalance(invoice), invoice.currency)}`}</Muted>
          </Card>

          <Input label="Why the credit is given" value={draft.reason} editable={editable} onChangeText={(r) => set({ reason: r })} placeholder="e.g. Price agreed lower after delivery" maxLength={300} />
          <DateField label="Credit date" value={draft.creditDate} onChange={(creditDate) => editable && set({ creditDate })} />

          {editable && invoice.items?.length ? (
            <>
              <Subtitle>From the invoice</Subtitle>
              {invoice.items.map((line) => {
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

          <View style={styles.save}>
            {problem ? <Muted style={preview.isError ? styles.problem : undefined}>{problem}</Muted> : null}
            <Button label={draft.unconfirmed ? 'Save again' : 'Save credit note'} onPress={confirmSave} loading={create.isPending} disabled={!!problem || create.isPending} />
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
