import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Button, Card, ListRow, Muted, Subtitle } from '@/components/ui';
import { DetailField } from '@/components/DetailField';
import { useAccountingAccess, useMoney, usePartyFinance } from '@/hooks/use-party-money';
import { useActionContext } from '@/hooks/use-actions';
import { recordPaymentRoute, useCanRecordPayment } from '@/hooks/use-record-payment';
import { countText } from '@/lib/accounting-home';
import { creditState, documentRoute, kindLabel, lateness, type PartyType } from '@/lib/party-money';
import { formatDate } from '@/lib/format';
import { colors, spacing, typography } from '@/theme';

/**
 * The "Money" card on a customer's or supplier's page (mobile roadmap 2.2, N1): what is open,
 * overdue and due soon, the credit limit, terms and tax numbers, and the open bills — all from the
 * server. The phone adds up nothing itself.
 */
export function MoneyCard({ partyType, partyId, partyName }: { partyType: PartyType; partyId: string; partyName: string }) {
  const query = usePartyFinance(partyType, partyId);
  const money = useMoney();
  const access = useAccountingAccess();
  // Mobile 2.3: receive a customer's payment from each open bill, or pay each open supplier bill.
  const side = partyType === 'CUSTOMER' ? 'customer' : 'supplier';
  const canPay = useCanRecordPayment(side);
  const f = query.data;
  const now = useActionContext();
  const payments = side === 'customer' ? { link: 'payments', label: 'Payments received' } : { link: 'supplier-payments', label: 'Payments made' };
  // An older server cannot list those of one party.
  const listsPayments = now.sees(payments.link) && now.serverCan('document-search');

  const buttons = (
    <>
      {access.statements ? (
        <Button
          label="Statement"
          icon="document-text-outline"
          variant="secondary"
          onPress={() => router.push({ pathname: '/statement', params: { type: partyType, id: partyId, name: partyName } } as unknown as Href)}
        />
      ) : null}
      {listsPayments ? <Button label={payments.label} icon="cash-outline" variant="secondary" onPress={() => router.push(`/${payments.link}?party=${partyId}` as Href)} /> : null}
    </>
  );

  if (query.isPending) {
    return (
      <Card style={styles.card}>
        <ActivityIndicator color={colors.primary} />
      </Card>
    );
  }
  // Refused (permission, shop scope) or gone: the page still works without the card.
  if (query.isError || !f) return buttons;

  const credit = creditState(f);
  const owedLabel = partyType === 'CUSTOMER' ? 'They owe you' : 'You owe them';

  return (
    <>
      <Subtitle>Money</Subtitle>
      <Card style={styles.card}>
        {f.open ? (
          <>
            <Muted style={styles.caption}>{owedLabel}</Muted>
            <Text style={styles.big} testID="money-open">{money(f.open.open)}</Text>
            <Muted style={styles.small}>{countText(f.open.openCount, 'open bill')}</Muted>
            <Row label={`Overdue · ${countText(f.open.overdueCount, 'bill')}`} value={money(f.open.overdue)} danger={f.open.overdueCount > 0} />
            <Row label={`Due in 7 days · ${countText(f.open.dueIn7DaysCount, 'bill')}`} value={money(f.open.dueIn7Days)} />
          </>
        ) : (
          <Muted>{partyType === 'CUSTOMER' ? 'Customer bills are not turned on for you.' : 'Supplier bills are not turned on for you.'}</Muted>
        )}
        {credit ? (
          <>
            <Row label="Credit limit" value={money(credit.limit)} />
            <Row label={credit.over ? 'Over the limit by' : 'Left to use'} value={money(credit.over ? Math.abs(Number(credit.available)) : credit.available)} danger={credit.over} />
          </>
        ) : null}
        {f.paymentTerms ? <DetailField label="Payment terms" value={f.paymentTerms} /> : null}
        {f.gstin ? <DetailField label="GSTIN" value={f.gstin} /> : null}
        {f.pan ? <DetailField label="PAN" value={f.pan} /> : null}
        {f.tdsSection ? <DetailField label="TDS section" value={`${f.tdsSection.code} · ${f.tdsSection.name}`} /> : null}
      </Card>

      {f.documents.length ? (
        <>
          <Subtitle>Open bills</Subtitle>
          {f.documents.map((doc) => {
            const route = documentRoute(partyType, doc);
            const late = lateness(doc.daysOverdue);
            return (
              <View key={doc.id}>
                <ListRow
                  title={`${doc.number} · ${kindLabel(doc.kind)}`}
                  subtitle={late ?? (doc.dueDate ? `Due ${formatDate(doc.dueDate)}` : formatDate(doc.documentDate))}
                  right={<Text style={[styles.amount, doc.daysOverdue > 0 && styles.danger]}>{money(doc.open)}</Text>}
                  onPress={route ? () => router.push(route as Href) : undefined}
                />
                {/* Below the row and not in it: the row is one stop for a screen reader. */}
                {canPay && Number(doc.open) > 0 ? (
                  <View style={styles.pay}>
                    <Button
                      label={side === 'customer' ? 'Receive' : 'Pay'}
                      size="sm"
                      variant="ghost"
                      fullWidth={false}
                      accessibilityLabel={`${side === 'customer' ? 'Receive payment for' : 'Pay'} ${doc.number}`}
                      onPress={() => router.push(recordPaymentRoute(side, doc.id) as never)}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </>
      ) : null}
      {buttons}
    </>
  );
}

function Row({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <View style={styles.row}>
      <Muted style={styles.rowLabel}>{label}</Muted>
      <Text style={[styles.rowValue, danger && styles.danger]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.xs },
  caption: { fontSize: typography.size.sm, fontWeight: '600' },
  big: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text },
  small: { fontSize: typography.size.xs, marginBottom: spacing.xs },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md, minHeight: 24, alignItems: 'center' },
  rowLabel: { fontSize: typography.size.sm, flexShrink: 1 },
  rowValue: { fontSize: typography.size.base, color: colors.text },
  amount: { fontSize: typography.size.base, fontWeight: '600', color: colors.text },
  pay: { alignItems: 'flex-end', backgroundColor: colors.card, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  danger: { color: colors.danger },
});
