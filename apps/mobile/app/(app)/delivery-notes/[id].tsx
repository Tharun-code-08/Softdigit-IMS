import { Alert, RefreshControl, ScrollView } from 'react-native';
import { Link, router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { showToast } from '@/components/Toast';
import { Button, Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { useDeliveryNote, useDeliveryNoteAction, usePickList } from '@/hooks/use-delivery-notes';
import { useCanMakeEwayBill } from '@/hooks/use-eway-bills';
import { invoiceFromKey, useInvoiceFrom } from '@/hooks/use-invoice-from';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { saveOutcome } from '@/lib/documents/save-outcome';
import { formatDate } from '@/lib/format';
import { isOnline } from '@/lib/network';
import { canMakeBills, hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/**
 * A delivery note (mobile 3.2, R3): where to pick its goods, then Post (the goods leave stock), Cancel a draft, and
 * invoice it once delivered. Serial-numbered lines carry the serials chosen when the note was made (mobile 3.4).
 */
export default function DeliveryNoteScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const user = useAuthStore((s) => s.user);
  const query = useDeliveryNote(id);
  const note = query.data;
  const pick = usePickList(id, note?.status === 'DRAFT');
  const act = useDeliveryNoteAction();
  const invoiceFrom = useInvoiceFrom();
  const modules = useMobileConfig().data?.modules;
  const usable = (key: string) => modules?.[key]?.usable !== false;
  // On an ended plan nothing can be saved, so no action is offered.
  const readOnly = useReadOnlyPlan();
  const canWrite = !readOnly && hasPermission(user, 'shop:write');
  const liveInvoices = (note?.invoices ?? []).filter((i) => i.status !== 'VOID');
  // Mobile 3.4: an e-way bill (delivery challan) for the delivery's goods, before or after they leave (the server refuses a second one).
  const canEway = useCanMakeEwayBill() && !!note && note.status !== 'CANCELLED';
  const canInvoice = !readOnly && note?.status === 'POSTED' && liveInvoices.length === 0 && usable('invoices') && canMakeBills(user);

  function run(action: 'post' | 'cancel') {
    if (!note) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'Deliveries are posted only while connected.');
    Alert.alert(action === 'post' ? 'Post the delivery?' : 'Cancel the draft?', action === 'post' ? 'The goods leave stock now.' : 'Nothing has left stock yet.', [
      { text: 'Back', style: 'cancel' },
      {
        text: action === 'post' ? 'Post' : 'Cancel draft',
        style: action === 'post' ? 'default' : 'destructive',
        onPress: async () => {
          try {
            await act.mutateAsync({ id: note.id, action });
            showToast(action === 'post' ? 'Delivered: stock updated' : 'Draft cancelled');
          } catch (err) {
            Alert.alert('Not done', getApiErrorMessage(err));
          }
        },
      },
    ]);
  }

  async function invoice() {
    if (!note) return;
    try {
      const made = await invoiceFrom.mutateAsync({ key: invoiceFromKey('dn', note.id, (note.invoices ?? []).length), shopId: note.shopId, customerId: note.customerId, deliveryNoteId: note.id });
      showToast(`Invoice ${made.invoiceNumber} made`);
      router.push(`/invoices/${made.id}` as Href);
    } catch (err) {
      if (saveOutcome(err) === 'refused') return void Alert.alert('No invoice made', getApiErrorMessage(err));
      // The same key is used again, so asking once more cannot make a second invoice.
      void query.refetch();
      Alert.alert('Not confirmed', 'We couldn’t tell whether the invoice was made. Look at the delivery’s invoices, or tap “Invoice this delivery” again: it is not made twice.');
    }
  }

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !note ? (
          <ErrorState message="Could not load this delivery note." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
            <Title>{note.dnNumber}</Title>
            <StatusBadge status={note.status} />
            <Card>
              <DetailField label="Customer" value={note.customer?.customerName ?? '—'} />
              <DetailField label="Date" value={formatDate(note.dnDate)} />
              {note.notes ? <DetailField label="Notes" value={note.notes} /> : null}
            </Card>

            <Subtitle>Lines</Subtitle>
            {(note.items ?? []).map((item) => (
              <ListRow key={item.id} title={`${item.product.productCode} — ${item.product.description}`} subtitle={`${Number(item.quantity)} ${item.uom}${item.product.isSerialised ? ' · serial-numbered' : ''}`} />
            ))}

            {note.status === 'DRAFT' && pick.data?.locations.length ? (
              <>
                <Subtitle>Where to pick</Subtitle>
                {pick.data.locations.map((group) => (
                  <Card key={group.location?.id ?? 'none'}>
                    <Muted>{group.location ? `${group.location.code} · ${group.location.name}` : 'No storage location set'}</Muted>
                    {group.lines.map((line) => (
                      <DetailField key={line.productId} label={`${line.productCode} ${line.description}`} value={`${Number(line.quantity)} ${line.uom}`} />
                    ))}
                  </Card>
                ))}
              </>
            ) : null}

            {canWrite && note.status === 'DRAFT' ? <Button label="Post (goods leave stock)" icon="checkmark" onPress={() => run('post')} loading={act.isPending} /> : null}
            {canWrite && note.status === 'DRAFT' ? <Button label="Cancel draft" variant="danger" onPress={() => run('cancel')} /> : null}
            {canEway ? <Button label="Make e-way bill" icon="car-outline" variant="secondary" onPress={() => router.push(`/eway-bills/new?deliveryNoteId=${note.id}` as Href)} /> : null}
            {canInvoice ? <Button label="Invoice this delivery" icon="receipt-outline" variant="secondary" onPress={invoice} loading={invoiceFrom.isPending} /> : null}

            {note.salesOrder ? (
              <>
                <Subtitle>Order</Subtitle>
                <Link href={`/sales-orders/${note.salesOrder.id}` as Href} asChild>
                  <ListRow title={note.salesOrder.soNumber} subtitle={note.salesOrder.status.toLowerCase()} />
                </Link>
              </>
            ) : null}
            {(note.invoices ?? []).map((inv) => (
              <Link key={inv.id} href={`/invoices/${inv.id}` as Href} asChild>
                <ListRow title={inv.invoiceNumber} subtitle={`Invoice · ${inv.status.toLowerCase()}`} />
              </Link>
            ))}
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
