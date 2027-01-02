import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { InvoiceFieldsSheet } from '@/components/InvoiceFieldsSheet';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, Section, Words } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { RefusalText } from '@/components/RefusalText';
import { SectionHeader } from '@/components/SectionHeader';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { cancelDeliveryNote, dnKeys, readDeliveryNote, shipDeliveryNote, useDeliveryNote, usePickList, useRefreshDeliveryNotes, type DeliveryNote } from '@/hooks/use-delivery-notes';
import { useMakeInvoice } from '@/hooks/use-invoice-from';
import { useStep } from '@/hooks/use-step';
import { ewayRoute, ewayTitle } from '@/lib/eway-bill';
import { formatDate } from '@/lib/format';
import { appliesTo, withoutAction, type OfferedAction } from '@/lib/kit/actions';
import { DELIVERY_NOTE_ACTIONS, type DeliveryNoteAction } from '@/lib/kit/actions/delivery-note';
import { documentStatus } from '@/lib/kit/document-status';
import { rereadRecord } from '@/lib/kit/reread';

const BILL_TEXT = 'Its lines are billed as they were delivered, at the prices and the GST of the order.';
/** Its goods are still to be picked. */
const isToPick = (note: DeliveryNote | undefined) => note !== undefined && appliesTo(DELIVERY_NOTE_ACTIONS, 'post', note);
const inUnits = (quantity: string | number, uom: string) => `${Number(quantity)} ${uom}`;

/** A delivery note: where to pick its goods, then post it (they leave stock), and bill it once delivered. A draft can be cancelled. */
export default function DeliveryNoteScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const queryClient = useQueryClient();
  const query = useDeliveryNote(id);
  const note = query.data;
  const pick = usePickList(id, isToPick(note));
  const refreshNotes = useRefreshDeliveryNotes();
  const step = useStep<DeliveryNote>({ record: note, reread: () => rereadRecord(queryClient, dnKeys.detail(id), () => readDeliveryNote(id)), onChanged: refreshNotes });
  const invoice = useMakeInvoice('dn', id, note?.invoices?.length ?? 0);
  const can = useActions(DELIVERY_NOTE_ACTIONS, note);
  const now = useActionContext();

  function onAction({ id: action, step: rules }: OfferedAction<DeliveryNote, DeliveryNoteAction>, one: DeliveryNote) {
    invoice.save.clearRefusal();
    if (action === 'make-eway-bill') return router.push(`/eway-bills/new?deliveryNoteId=${one.id}` as Href);
    if (action === 'invoice') {
      step.clear();
      return void invoice.begin({ shopId: one.shopId, customerId: one.customerId, deliveryNoteId: one.id }, { title: `Make the bill for ${one.dnNumber}?`, message: BILL_TEXT });
    }
    if (!rules) return;
    if (action === 'post') return void step.take(one, { id: action, rules, send: (headers) => shipDeliveryNote(one.id, headers) });
    return void step.take(one, { id: action, rules, send: (headers) => cancelDeliveryNote(one.id, headers) });
  }

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this delivery note"
        record={{ kind: 'delivery-note', id }}
        head={({ dnNumber, status, customer }) => ({ title: dnNumber, statuses: [documentStatus('delivery-note', status)], who: customer?.customerName })}
        // While it is not known whether the bill was made, that is asked about in place of the button.
        actions={invoice.save.unknown ? withoutAction(can, 'invoice') : can}
        onAction={onAction}
        step={step}
        busyAction={invoice.save.busy ? 'invoice' : null}
        notes={invoice.save.unknown ? <UnknownSavePanel save={invoice.save} what="bill" /> : invoice.save.refusal ? <RefusalText refusal={invoice.save.refusal} /> : null}
        onPull={isToPick(note) ? pick.refetch : undefined}
      >
        {(one) => {
          const { items = [], salesOrder, invoices = [], ewayBills = [] } = one;
          const places = isToPick(one) ? (pick.data?.locations ?? []) : [];
          return (
            <>
              <Section>
                <DetailField label="Date" value={formatDate(one.dnDate)} />
                {one.shop ? <DetailField label="Shop" value={one.shop.shopName} /> : null}
                {one.notes ? <DetailField label="Notes" value={one.notes} /> : null}
              </Section>

              <Section title={`Lines (${items.length})`}>
                {items.map(({ id: itemId, product, quantity, uom, serialNumbers = [] }, index) => (
                  <Item key={itemId} first={index === 0}>
                    <Words tone="strong">{product.description}</Words>
                    <Words tone="muted">{`${product.productCode} · ${inUnits(quantity, uom)}`}</Words>
                    {serialNumbers.length > 0 ? <Words tone="muted">{`Serial numbers: ${serialNumbers.join(', ')}`}</Words> : product.isSerialised ? <Words tone="muted">Serial-numbered</Words> : null}
                  </Item>
                ))}
              </Section>

              {places.length > 0 ? <SectionHeader title="Where to pick" icon="location-outline" /> : null}
              {places.map(({ location, lines }) => (
                <Section key={location?.id ?? 'none'} title={location ? `${location.code} · ${location.name}` : 'No storage area set'}>
                  {lines.map((line) => <DetailField key={line.productId} label={`${line.productCode} ${line.description}`} value={inUnits(line.quantity, line.uom)} />)}
                </Section>
              ))}

              {salesOrder && now.sees('sales-orders') ? (
                <OpenCard title={salesOrder.soNumber} about="The order it delivers" statuses={[documentStatus('sales-order', salesOrder.status)]} hint="Opens the order" onPress={() => router.push(`/sales-orders/${salesOrder.id}` as Href)} />
              ) : null}
              {invoices.length > 0 ? <SectionHeader title="Bills" count={invoices.length} icon="receipt-outline" /> : null}
              {invoices.map(({ id: invoiceId, invoiceNumber, status }) => (
                <OpenCard key={invoiceId} title={invoiceNumber} statuses={[documentStatus('invoice', status)]} hint="Opens the bill" onPress={() => router.push(`/invoices/${invoiceId}` as Href)} />
              ))}
              {ewayBills.length > 0 && now.sees('eway-bills') ? <SectionHeader title="E-way bills" count={ewayBills.length} icon="car-outline" /> : null}
              {now.sees('eway-bills') ? ewayBills.map(({ id: ewayId, ewayBillNumber, status }) => (
                <OpenCard
                  key={ewayId}
                  title={ewayTitle({ status, ewayBillNumber })}
                  statuses={[documentStatus('eway-bill', status)]}
                  hint="Opens the e-way bill"
                  onPress={() => router.push(ewayRoute({ id: ewayId, shopId: one.shopId }) as Href)}
                />
              )) : null}
            </>
          );
        }}
      </RecordPage>
      {invoice.isAsking && note ? (
        <InvoiceFieldsSheet title={`Make the bill for ${note.dnNumber}?`} text={BILL_TEXT} from={{ shopId: note.shopId, customerId: note.customerId, deliveryNoteId: note.id }} invoice={invoice} />
      ) : null}
    </PermissionGate>
  );
}
