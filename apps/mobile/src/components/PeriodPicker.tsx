import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FilterChips } from '@/components/FilterChips';
import { Button, Input } from '@/components/ui';
import { PERIOD_LABELS, periodRange, rangeProblem, todayString, type DateRange, type PeriodKind } from '@/lib/periods';
import { colors, spacing } from '@/theme';

/**
 * Period chips for statements and reports (mobile 2.2). "Pick dates" asks for both dates and applies
 * them when they make sense. Calls `onChange` with the range to show.
 */
export function PeriodPicker({
  kinds,
  initial,
  fyStartMonth,
  onChange,
}: {
  kinds: PeriodKind[];
  initial: Exclude<PeriodKind, 'custom'>;
  fyStartMonth: number;
  onChange: (range: DateRange, kind: PeriodKind) => void;
}) {
  const [kind, setKind] = useState<PeriodKind>(initial);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (kind !== 'custom') onChange(periodRange(kind, todayString(), fyStartMonth), kind);
    // Re-run when the financial year start arrives from the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, fyStartMonth]);

  function apply() {
    const problem = rangeProblem({ from: from.trim(), to: to.trim() });
    setError(problem);
    if (!problem) onChange({ from: from.trim(), to: to.trim() }, 'custom');
  }

  return (
    <View style={styles.wrap}>
      <FilterChips options={kinds.map((k) => ({ value: k, label: PERIOD_LABELS[k] }))} value={kind} onChange={(v) => setKind(v as PeriodKind)} />
      {kind === 'custom' ? (
        <View style={styles.custom}>
          <View style={styles.row}>
            <View style={styles.flex}>
              <Input label="From" placeholder="YYYY-MM-DD" value={from} onChangeText={setFrom} keyboardType="numbers-and-punctuation" maxLength={10} />
            </View>
            <View style={styles.flex}>
              <Input label="To" placeholder="YYYY-MM-DD" value={to} onChangeText={setTo} keyboardType="numbers-and-punctuation" maxLength={10} />
            </View>
          </View>
          {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
          <Button label="Show" size="sm" variant="secondary" onPress={apply} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  custom: { gap: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  error: { color: colors.dangerSolid, fontSize: 14 },
});
