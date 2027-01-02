import { router, useLocalSearchParams, type Href } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { OpenCard } from '@/components/kit/OpenCard';
import { Section } from '@/components/kit/Parts';
import { RecordPage } from '@/components/kit/RecordPage';
import { PermissionGate } from '@/components/PermissionGate';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { useActionContext } from '@/hooks/use-actions';
import { useCreditNote, type CreditNote } from '@/hooks/use-credit-notes';
import { formatDate, formatMoney } from '@/lib/format';
import { documentStatus } from '@/lib/kit/document-status';
import { paperOf } from '@/lib/kit/hand-over';

const totalsOf = ({ amount, taxableValue, cgstAmount, sgstAmount, igstAmount, cessAmount }: CreditNote) => ({ totalValue: amount, taxableValue, totalCgst: cgstAmount, totalSgst: sgstAmount, totalIgst: igstAmount, totalCess: cessAmount });

/** A credit note: why it was given, its lines, and what it has settled. */
export default function CreditNoteScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const query = useCreditNote(id);
  const now = useActionContext();

  return (
    <PermissionGate permission="shop:read">
      <RecordPage
        query={query}
        about="this credit note"
        record={{ kind: 'credit-note', id }}
        head={({ creditNumber, status, customer, amount }) => ({ title: creditNumber, statuses: [documentStatus('credit-note', status)], who: customer?.customerName, amount: formatMoney(amount) })}
        handOver={({ id: documentId, creditNumber: number, status, updatedAt }) => ({ paper: paperOf('credit-note', { id: documentId, number, status, version: updatedAt ?? status }, now.can) })}
      >
        {(note) => {
          const { customer, invoice, return: back, appliedAmt, handedBack, amount, remarks } = note;
          return (
            <>
              <Section>
                <DetailField label="Date" value={formatDate(note.creditDate)} />
                <DetailField label="Reason" value={note.reason} />
                <DetailField label="Settled on invoices" value={formatMoney(Math.max(0, appliedAmt - handedBack))} />
                {handedBack > 0 ? <DetailField label="Handed back" value={formatMoney(handedBack)} /> : null}
                <DetailField label="Still to use" value={formatMoney(Math.max(0, amount - appliedAmt))} />
                {remarks ? <DetailField label="Remarks" value={remarks} /> : null}
              </Section>

              <ServerTotalsCard lines={note.items} totals={totalsOf(note)} />

              {customer && now.sees('customers') ? <OpenCard title={customer.customerName} about={customer.customerCode ?? 'Customer'} hint="Opens the customer" onPress={() => router.push(`/customers/${customer.id}` as Href)} /> : null}
              {invoice ? <OpenCard title={invoice.invoiceNumber} about="The invoice it credits" hint="Opens the invoice" onPress={() => router.push(`/invoices/${invoice.id}` as Href)} /> : null}
              {back && now.sees('returns') ? <OpenCard title={back.returnNumber} about="The return it is from" hint="Opens the return" onPress={() => router.push(`/returns/${back.id}` as Href)} /> : null}
            </>
          );
        }}
      </RecordPage>
    </PermissionGate>
  );
}
