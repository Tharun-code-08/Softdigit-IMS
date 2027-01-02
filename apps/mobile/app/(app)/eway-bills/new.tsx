import { useLocalSearchParams, type Href } from 'expo-router';
import { ReadGate } from '@/components/forms/EditGate';
import { TransportFields } from '@/components/forms/TransportFields';
import { FormPage } from '@/components/kit/FormPage';
import { Section, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { SaveFooter } from '@/components/SaveFooter';
import { EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { useActions } from '@/hooks/use-actions';
import { useCreateForm } from '@/hooks/use-create-form';
import { useDeliveryNote } from '@/hooks/use-delivery-notes';
import { postEwayBill, useRefreshEwayBills, type EwayBill } from '@/hooks/use-eway-bills';
import { useInsteadOfForm } from '@/hooks/use-instead-of-form';
import { useInvoice } from '@/hooks/use-invoices';
import { useShopScope } from '@/hooks/use-shop-scope';
import { deliveryEwayIsOver, emptyTransport, ewayRoute, invoiceEwayIsOver, isEmptyTransport, keptTransport, transportBody, transportProblems, type EwaySource, type KeptEwayBill, type TransportForm } from '@/lib/eway-bill';
import { isOffered } from '@/lib/kit/actions';
import { DELIVERY_NOTE_ACTIONS } from '@/lib/kit/actions/delivery-note';
import { INVOICE_ACTIONS } from '@/lib/kit/actions/invoice';
import { useIsOnline } from '@/lib/network';

/** A draft e-way bill from an invoice or a delivery note: the server takes the goods, values and addresses from it, and the phone adds how they travel. */
export default function NewEwayBillScreen() {
  const { invoiceId, deliveryNoteId } = useLocalSearchParams<{ invoiceId?: string; deliveryNoteId?: string }>();
  return (
    <PermissionGate permission={['shop:write', 'eway_bill:write']}>
      {invoiceId ? <FromInvoice id={invoiceId} /> : deliveryNoteId ? <FromDelivery id={deliveryNoteId} /> : (
        <Screen><EmptyState icon="car-outline" message="Open a customer bill or a delivery note and make its e-way bill from there." /></Screen>
      )}
    </PermissionGate>
  );
}

function FromInvoice({ id }: { id: string }) {
  const query = useInvoice(id);
  const can = useActions(INVOICE_ACTIONS, query.data);
  return (
    <ReadGate query={query} about="this customer bill">
      {(invoice) => <Transport from={{ invoiceId: id }} document={invoice} title={`Customer bill ${invoice.invoiceNumber}`} over={invoiceEwayIsOver(invoice)} isOffered={isOffered(can, 'make-eway-bill')} />}
    </ReadGate>
  );
}

function FromDelivery({ id }: { id: string }) {
  const query = useDeliveryNote(id);
  const can = useActions(DELIVERY_NOTE_ACTIONS, query.data);
  return (
    <ReadGate query={query} about="this delivery note">
      {(note) => <Transport from={{ deliveryNoteId: id }} document={note} title={`Delivery note ${note.dnNumber}`} over={deliveryEwayIsOver(note)} isOffered={isOffered(can, 'make-eway-bill')} />}
    </ReadGate>
  );
}

function Transport({ from, document: { id: sourceId, shopId, customer }, title, over, isOffered: isHere }: {
  from: EwaySource;
  document: { id: string; shopId: string; customer?: { customerName: string } | null };
  title: string;
  /** Why it is too late for one, or null. */
  over: string | null;
  isOffered: boolean;
}) {
  const isOnline = useIsOnline();
  const { shops } = useShopScope();
  const refreshBills = useRefreshEwayBills();
  const form = useCreateForm<TransportForm, KeptEwayBill, EwayBill>({
    form: `eway-bill:${sourceId}`,
    start: () => emptyTransport,
    isEmpty: isEmptyTransport,
    // An older version of the app kept a save without its shop, which is that of the document.
    send: (bill, key) => postEwayBill({ ...bill, shopId: bill.shopId ?? shopId }, key),
    shownFrom: keptTransport,
    route: (id) => ewayRoute({ id, shopId }) as Href,
    what: 'e-way bill',
    saved: (bill) => `Draft e-way bill made${bill ? ` from ${bill.documentNumber}` : ''}`,
    onSaved: refreshBills,
  });
  const instead = useInsteadOfForm(form, { over, isOffered: isHere, notHere: 'E-way bills can’t be made here.' });
  if (instead) return <Screen><EmptyState icon="lock-closed-outline" message={instead} /></Screen>;

  const about = [customer?.customerName, shops.length > 1 ? shops.find(({ id }) => id === shopId)?.shopName : null].filter(Boolean).join(' · ');
  return (
    <FormPage
      form={form}
      foot={
        <SaveFooter
          {...form.foot}
          label="Make the draft"
          reason={isOnline ? null : 'You’re offline. What you typed is kept on this phone until you’re connected.'}
          onSave={() => void form.submit({ from, body: transportBody(form.values), shopId }, transportProblems(form.values))}
        />
      }
    >
      <Section title={title}>
        {about ? <Words>{about}</Words> : null}
        <Words tone="muted">The goods, values and addresses come from this document.</Words>
      </Section>
      <Subtitle>How the goods travel</Subtitle>
      <TransportFields field={form.field} />
      <Muted>The vehicle and distance can wait for the draft, but the GST portal needs both to generate the e-way bill.</Muted>
    </FormPage>
  );
}
