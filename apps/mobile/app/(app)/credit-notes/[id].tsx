import { RefreshControl, ScrollView } from 'react-native';
import { Link, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { DetailField } from '@/components/DetailField';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { ServerTotalsCard } from '@/components/ServerTotals';
import { StatusBadge } from '@/components/StatusBadge';
import { Card, ListRow, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { useCreditNote } from '@/hooks/use-credit-notes';
import { formatDate, formatMoney } from '@/lib/format';

/** A credit note with its lines, what it settled and its PDF (mobile 2.4, Q2). */
export default function CreditNoteScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const id = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';
  const query = useCreditNote(id);
  const note = query.data;

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        {query.isLoading ? (
          <DetailSkeleton />
        ) : query.isError || !note ? (
          <ErrorState message="Could not load this credit note." onRetry={() => query.refetch()} />
        ) : (
          <ScrollView refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
            <Title>{note.creditNumber}</Title>
            <StatusBadge status={note.status} />
            <Card>
              <DetailField label="Date" value={formatDate(note.creditDate)} />
              <DetailField label="Reason" value={note.reason} />
              <DetailField label="Settled on invoices" value={formatMoney(Math.max(0, note.appliedAmt - note.handedBack))} />
              {note.handedBack > 0 ? <DetailField label="Handed back" value={formatMoney(note.handedBack)} /> : null}
              <DetailField label="Still to use" value={formatMoney(Math.max(0, note.amount - note.appliedAmt))} />
            </Card>

            <Subtitle>Lines</Subtitle>
            <ServerTotalsCard
              lines={note.items}
              totals={{ totalValue: note.amount, taxableValue: note.taxableValue, totalCgst: note.cgstAmount, totalSgst: note.sgstAmount, totalIgst: note.igstAmount, totalCess: note.cessAmount }}
            />

            {note.customer ? (
              <>
                <Subtitle>Customer</Subtitle>
                <Link href={`/customers/${note.customer.id}` as Href} asChild>
                  <ListRow title={note.customer.customerName} subtitle={note.customer.customerCode ?? ''} />
                </Link>
              </>
            ) : null}
            {note.invoice ? (
              <>
                <Subtitle>Invoice</Subtitle>
                <Link href={`/invoices/${note.invoice.id}` as Href} asChild>
                  <ListRow title={note.invoice.invoiceNumber} subtitle="The invoice it credits" />
                </Link>
              </>
            ) : null}
            {note.remarks ? <Muted>{note.remarks}</Muted> : null}

            <PdfDownloadButton url={`/credit-notes/${note.id}/pdf`} filename={`${note.creditNumber}.pdf`} label="Share as PDF" />
          </ScrollView>
        )}
      </Screen>
    </PermissionGate>
  );
}
