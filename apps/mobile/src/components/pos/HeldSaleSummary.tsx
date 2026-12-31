import { StyleSheet, Text, View } from 'react-native';
import { Muted } from '@/components/ui';
import type { HeldSale } from '@/hooks/use-pos';
import { formatMoney } from '@/lib/format';
import { methodLabel } from '@/lib/pos/till';
import { colors, typography } from '@/theme';

/** What was sent in a sale whose end is not known: the buyer, the lines and how it was paid. */
export function HeldSaleSummary({ sale }: { sale: HeldSale }) {
  const { summary, request } = sale;
  return (
    <View>
      <Text style={styles.strong}>{`${formatMoney(summary.total, summary.currency)} · ${summary.customer}`}</Text>
      {summary.lines.map((line, index) => (
        <Muted key={index}>{`${line.quantity} × ${line.label}`}</Muted>
      ))}
      <Muted>{request.payments.map((p) => `${methodLabel(p.method)} ${formatMoney(p.amount, summary.currency)}${p.reference ? ` (${p.reference})` : ''}`).join(' · ')}</Muted>
    </View>
  );
}

const styles = StyleSheet.create({ strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text } });
