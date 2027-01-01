import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FilterChips } from '@/components/FilterChips';
import { DayField } from '@/components/kit/Fields';
import { Button } from '@/components/ui';
import { companyToday } from '@/lib/kit/clock';
import { PERIOD_LABELS, periodRange, rangeProblem, type DateRange, type PeriodKind } from '@/lib/periods';
import { spacing } from '@/theme';

/**
 * Period chips for statements and reports. "Pick dates" starts with the days that are shown, and asks for nothing before "Show" is
 * pressed. Calls `onChange` with the range to show.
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
  const [picked, setPicked] = useState<DateRange>(() => periodRange(initial, companyToday(), fyStartMonth));
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (kind === 'custom') return;
    const range = periodRange(kind, companyToday(), fyStartMonth);
    setPicked(range);
    onChange(range, kind);
    // Re-run when the financial year start arrives from the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, fyStartMonth]);

  function pick(more: Partial<DateRange>) {
    setPicked((now) => ({ ...now, ...more }));
    setProblem(null);
  }
  function show() {
    const wrong = rangeProblem(picked);
    setProblem(wrong);
    if (!wrong) onChange(picked, 'custom');
  }

  return (
    <View>
      <FilterChips options={kinds.map((one) => ({ value: one, label: PERIOD_LABELS[one] }))} value={kind} onChange={(next) => setKind(next as PeriodKind)} />
      {kind === 'custom' ? (
        <View style={styles.custom}>
          <DayField label="From" value={picked.from} onChange={(from) => pick({ from })} max={picked.to} />
          <DayField label="To" value={picked.to} onChange={(to) => pick({ to })} min={picked.from} error={problem ?? undefined} />
          <Button label="Show" size="sm" variant="secondary" onPress={show} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ custom: { marginBottom: spacing.sm } });
