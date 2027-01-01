import { Alert, RefreshControl, ScrollView } from 'react-native';
import { Link, router, useLocalSearchParams, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { showToast } from '@/components/Toast';
import { Button, Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { WhatsAppSend } from '@/components/WhatsAppSend';
import { useDeleteQuotation, useQuotation, useQuotationAction, type QuotationAction } from '@/hooks/use-quotations';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate, formatMoney } from '@/lib/format';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { quoteActions, SEND_LABEL, sentWords, wasSentElsewhere } from '@/lib/quotation-actions';
import { useAuthStore } from '@/store/authStore';

const WORDS = {
  offline: 'This works only while connected.',
  alreadySent: 'This quote was already sent.',
  unreachable: 'Add the customer’s email or mobile number to send this quote.',
} as const;

type Ask = { title: string; message: string; confirmLabel: string; tone?: 'danger' };

/** A price quote (mobile 3.2, R2): send it to the customer, record that they agreed, cancel it, or turn it into an order. */
export default function QuotationScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const user = useAuthStore((s) => s.user);
  const query = useQuotation(id);
  const quote = query.data;
  const act = useQuotationAction();
  const remove = useDeleteQuotation();
  const readOnly = useReadOnlyPlan();
  const canWrite = !readOnly && hasPermission(user, 'shop:write');
  const can = quote ? quoteActions(quote) : null;
  const busy = act.isPending || remove.isPending;

  async function run(action: QuotationAction, options: { done?: string; ask?: Ask; agreedInPerson?: boolean } = {}) {
    if (!quote) return;
    if (options.ask && !(await confirmAction(options.ask))) return;
    if (!isOnline()) return Alert.alert('You’re offline', WORDS.offline);
    const sending = action === 'send' || action === 'resend';
    try {
      const reply = await act.mutateAsync({ id: quote.id, action, agreedInPerson: options.agreedInPerson });
      showToast(sending ? sentWords(quote.sendBy, reply) : (options.done ?? 'Done'));
      if (action === 'convert-to-sales-order' && reply.salesOrderId) router.push(`/sales-orders/${reply.salesOrderId}` as Href);
    } catch (err) {
      // Sent already (a second press, or from another device): that is not a failure.
      if (sending) {
        const now = (await query.refetch()).data?.status;
        if (wasSentElsewhere(now)) return showToast(WORDS.alreadySent);
      }
      Alert.alert('Not done', getApiErrorMessage(err));
    }
  }

  async function onDelete() {
    if (!quote) return;
    const yes = await confirmAction({ title: 'Delete this draft?', message: 'It was never sent. It can’t be brought back.', confirmLabel: 'Delete', tone: 'danger' });
    if (!yes) return;
    if (!isOnline()) return Alert.alert('You’re offline', WORDS.offline);
    try {
      await remove.mutateAsync(quote.id);
      showToast('Draft deleted');
      if (router.canGoBack()) router.back();
      else router.replace('/quotations' as Href);
    } catch (err) {
      void query.refetch();
      Alert.alert('Not deleted', getApiErrorMessage(err));
    }
  }

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !quote ? (
          <ErrorState message={getApiErrorMessage(query.error, 'Could not load this quote.')} onRetry={() => query.refetch()} />
        ) : (
          <ScrollView refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
            <Title>{quote.quoteNumber}</Title>
            <StatusBadge status={quote.status} />
            <Card>
              <DetailField label="Customer" value={quote.customer?.customerName ?? '—'} />
              <DetailField label="Date" value={formatDate(quote.quoteDate)} />
              {quote.validUntil ? <DetailField label="Valid until" value={formatDate(quote.validUntil)} /> : null}
              <DetailField label="Total (before GST)" value={formatMoney(Number(quote.totalValue))} />
            </Card>
            <Subtitle>Lines</Subtitle>
            {(quote.items ?? []).map((item) => (
              <ListRow key={item.id} title={item.product ? `${item.product.productCode} — ${item.product.description}` : 'Line'} subtitle={`${Number(item.quantity)} ${item.uom} × ${formatMoney(Number(item.unitPrice))} = ${formatMoney(Number(item.lineValue))}`} />
            ))}
            {quote.remarks ? <Muted>{quote.remarks}</Muted> : null}

            {canWrite && can ? (
              <>
                {(can.send || can.resend) && quote.sendBy && quote.sendBy !== 'none' ? (
                  <Button
                    label={can.resend ? `${SEND_LABEL[quote.sendBy]} again` : SEND_LABEL[quote.sendBy]}
                    icon={quote.sendBy === 'whatsapp' ? 'logo-whatsapp' : 'mail-outline'}
                    loading={act.isPending}
                    disabled={busy}
                    onPress={() => void run(can.resend ? 'resend' : 'send')}
                  />
                ) : null}
                {can.unreachable ? <Muted>{WORDS.unreachable}</Muted> : null}
                {can.agree === 'sent' ? (
                  <Button label="Customer accepted" icon="checkmark" variant="secondary" disabled={busy} onPress={() => void run('accept', { done: 'Marked accepted' })} />
                ) : null}
                {can.agree === 'in-person' ? (
                  <Button
                    label="Customer agreed face to face"
                    icon="checkmark"
                    variant="secondary"
                    disabled={busy}
                    onPress={() =>
                      void run('accept', {
                        done: 'Marked accepted',
                        agreedInPerson: true,
                        ask: { title: 'Customer agreed?', message: 'The quote is marked accepted without being sent.', confirmLabel: 'Yes, they agreed' },
                      })
                    }
                  />
                ) : null}
                {can.convert ? (
                  <Button
                    label="Turn into a sales order"
                    icon="cart-outline"
                    disabled={busy}
                    onPress={() =>
                      void run('convert-to-sales-order', {
                        done: 'Sales order made',
                        ask: { title: 'Make the sales order?', message: 'Its lines and prices become a draft order to confirm.', confirmLabel: 'Make the order' },
                      })
                    }
                  />
                ) : null}
                {can.cancel ? (
                  <Button
                    label="Cancel quote"
                    variant="danger"
                    disabled={busy}
                    onPress={() =>
                      void run('cancel', {
                        done: 'Quote cancelled',
                        ask: { title: 'Cancel this quote?', message: 'It can’t be sent or turned into an order afterwards.', confirmLabel: 'Cancel the quote', tone: 'danger' },
                      })
                    }
                  />
                ) : null}
                {can.remove ? <Button label="Delete draft" icon="trash-outline" variant="ghost" loading={remove.isPending} disabled={busy} onPress={() => void onDelete()} /> : null}
              </>
            ) : null}
            <PdfDownloadButton url={`/documents/sales-quotation/${quote.id}/pdf`} filename={`${quote.quoteNumber}.pdf`} label="Share as PDF" />
            {can?.whatsapp ? <WhatsAppSend kind="sales-quotation" documentId={quote.id} customerId={quote.customer?.id ?? null} /> : null}
            {quote.salesOrderId ? (
              <Link href={`/sales-orders/${quote.salesOrderId}` as Href} asChild>
                <ListRow title="Its sales order" subtitle="Open the order made from this quote" />
              </Link>
            ) : null}
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
