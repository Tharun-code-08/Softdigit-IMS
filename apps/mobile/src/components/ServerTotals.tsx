import { StyleSheet, Text, View } from 'react-native';
import { Card, Muted } from '@/components/ui';
import { DetailField } from '@/components/DetailField';
import type { ServerLine, ServerTotals as Totals } from '@/hooks/use-document-preview';
import { formatMoney } from '@/lib/format';
import { colors, spacing, typography } from '@/theme';

const n = (v: string | number | null | undefined) => Number(v ?? 0);

/**
 * A document's lines and totals exactly as the server worked them out (mobile 2.4). The phone shows these and
 * nothing it adds up itself. `extra` rows (TDS, what the supplier is paid…) come after the total.
 */
export function ServerTotalsCard({
  lines,
  totals,
  placeOfSupply,
  pricesIncludeTax,
  currency,
  extra = [],
  stale,
}: {
  lines: ServerLine[];
  totals: Totals;
  placeOfSupply?: string | null;
  pricesIncludeTax?: boolean;
  currency?: string | null;
  extra?: { label: string; value: string | number }[];
  /** The form changed since this was worked out. */
  stale?: boolean;
}) {
  const money = (v: string | number | null | undefined) => formatMoney(n(v), currency);
  const igst = n(totals.totalIgst) > 0;
  const note = [
    pricesIncludeTax === undefined ? null : pricesIncludeTax ? 'Prices include GST.' : 'GST is added to the prices.',
    placeOfSupply ? `Place of supply: state ${placeOfSupply}.` : null,
    stale ? 'Updating…' : null,
  ].filter(Boolean).join(' ');
  return (
    <Card style={stale ? styles.stale : undefined}>
      {lines.map((line) => (
        <View key={line.lineNo} style={styles.line} accessible accessibilityLabel={`${line.description ?? `Item ${line.lineNo}`}: ${money(line.lineValue)}`}>
          <View style={styles.lineText}>
            <Text style={styles.description}>{line.description ?? `Item ${line.lineNo}`}</Text>
            <Muted>
              {`${n(line.quantity)} ${line.uom ?? ''} × ${money(line.unitPrice ?? line.unitCost)}${n(line.discountAmount) > 0 ? ` − ${money(line.discountAmount)}` : ''} · GST ${n(line.gstRate)}%`}
            </Muted>
          </View>
          <Text style={styles.amount}>{money(line.lineValue)}</Text>
        </View>
      ))}
      <DetailField label="Before GST" value={money(totals.taxableValue)} />
      {igst ? (
        <DetailField label="IGST" value={money(totals.totalIgst)} />
      ) : (
        <>
          <DetailField label="CGST" value={money(totals.totalCgst)} />
          <DetailField label="SGST" value={money(totals.totalSgst)} />
        </>
      )}
      {n(totals.totalCess) > 0 ? <DetailField label="Cess" value={money(totals.totalCess)} /> : null}
      <DetailField label="Total" value={money(totals.totalValue)} />
      {extra.map((row) => (
        <DetailField key={row.label} label={row.label} value={money(row.value)} />
      ))}
      {note ? <Muted style={styles.note}>{note}</Muted> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  stale: { opacity: 0.6 },
  // With large text the amount goes below.
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.borderLight },
  lineText: { flexGrow: 1, flexShrink: 1, flexBasis: 180 },
  description: { fontSize: typography.size.base, color: colors.text },
  amount: { fontSize: typography.size.base, color: colors.text, fontWeight: typography.weight.semibold as '600' },
  note: { marginTop: spacing.sm },
});
