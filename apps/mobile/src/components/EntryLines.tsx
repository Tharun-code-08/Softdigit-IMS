import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Muted, Subtitle } from '@/components/ui';
import { useMoney } from '@/hooks/use-party-money';
import type { EntryState } from '@/hooks/use-entries';
import { formatDate } from '@/lib/format';
import { colors, spacing, typography } from '@/theme';

const TEXT = {
  forbidden: 'Your role can’t see the lines of this entry.',
  again: 'Try again',
  date: 'Date',
  debit: 'Debit',
  credit: 'Credit',
  noLines: 'No lines.',
  unresolved: 'Not every bill this is set against could be read, so it cannot be approved here. Approve it on the website.',
};

/** A journal or payment entry, read only: its facts, its amounts and every line. */
export function EntryLines({ entry }: { entry: EntryState }) {
  const money = useMoney();
  const { view } = entry;

  if (!view) {
    if (entry.loading) return <ActivityIndicator color={colors.primary} />;
    return (
      <Card style={styles.card}>
        <Text style={styles.error} accessibilityRole="alert">{entry.forbidden ? TEXT.forbidden : (entry.error ?? '')}</Text>
        {!entry.forbidden ? <Button label={TEXT.again} variant="secondary" size="sm" onPress={entry.retry} /> : null}
      </Card>
    );
  }

  return (
    <>
      <Card style={styles.card}>
        <Fact label={TEXT.date} value={formatDate(view.date)} />
        {view.facts.map((fact) => (
          <Fact key={fact.label} label={fact.label} value={fact.value} />
        ))}
        {view.amounts.map((fact) => (
          <Fact key={fact.label} label={fact.label} value={money(fact.value)} strong />
        ))}
      </Card>
      {view.lines.length > 0 || view.kind === 'JOURNAL_ENTRY' ? (
        <Card style={styles.card}>
          <Subtitle>{view.linesTitle}</Subtitle>
          {view.lines.length === 0 ? <Muted>{TEXT.noLines}</Muted> : null}
          {view.unresolved ? <Text style={styles.error} accessibilityRole="alert">{TEXT.unresolved}</Text> : null}
          {view.lines.map((line) => (
            <View key={line.key} style={styles.line}>
              <View style={styles.main}>
                <Text style={styles.title}>{line.title}</Text>
                {line.party ? <Muted style={styles.small}>{entry.parties[line.party.id] ?? (line.party.type === 'CUSTOMER' ? 'Customer' : 'Supplier')}</Muted> : null}
                {line.note ? <Muted style={styles.small}>{line.note}</Muted> : null}
              </View>
              <View style={styles.amounts}>
                {line.debit ? <Text style={styles.amount}>{`${TEXT.debit} ${money(line.debit)}`}</Text> : null}
                {line.credit ? <Text style={styles.amount}>{`${TEXT.credit} ${money(line.credit)}`}</Text> : null}
                {line.amount ? <Text style={styles.amount}>{money(line.amount)}</Text> : null}
              </View>
            </View>
          ))}
        </Card>
      ) : null}
    </>
  );
}

function Fact({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.fact}>
      <Muted style={styles.label}>{label}</Muted>
      <Text style={[styles.value, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm },
  fact: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md },
  label: { fontSize: typography.size.sm },
  value: { color: colors.text, fontSize: typography.size.base, flexShrink: 1, textAlign: 'right' },
  strong: { fontWeight: '700' },
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: spacing.md, paddingVertical: spacing.xs, borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth },
  main: { flexGrow: 1, flexShrink: 1, flexBasis: 160, gap: 2 },
  title: { color: colors.text, fontSize: typography.size.base },
  small: { fontSize: typography.size.xs },
  amounts: { alignItems: 'flex-end' },
  amount: { color: colors.text, fontSize: typography.size.sm, fontWeight: '600' },
  error: { color: colors.danger, fontSize: typography.size.base },
});
