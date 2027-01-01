import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { fromDateString, toDateString } from '@/components/DateField';
import { SelectSheet } from '@/components/SelectSheet';
import { IconButton } from '@/components/ui';
import { companyToday } from '@/lib/hr/clock';
import { addDays, addMonths, formatDay, formatMonth, monthsBetween } from '@/lib/hr/dates';
import { colors, radius, spacing, typography } from '@/theme';

/** One step back and one step on, such as from month to month. Without `onPress` there is no further one. */
type Step = { label: string; onPress?: () => void };

/** What a page is about, with the one before and the one after it. A tap on it opens something to choose from. */
export function HrStepper({ label, text, back, on, onOpen }: { label: string; text: string; back: Step; on: Step; onOpen?: () => void }) {
  return (
    <View style={styles.stepper}>
      <Arrow step={back} icon="chevron-back" />
      <Pressable onPress={onOpen} disabled={!onOpen} style={({ pressed }) => [styles.now, pressed && styles.pressed]} accessibilityRole={onOpen ? 'button' : 'text'} accessibilityLabel={`${label}: ${text}`} accessibilityHint={onOpen ? 'Opens a list to choose from' : undefined} accessibilityLiveRegion="polite">
        <Text style={styles.text}>{text}</Text>
      </Pressable>
      <Arrow step={on} icon="chevron-forward" />
    </View>
  );
}

/** At the end of the line the arrow goes, and its place stays. */
function Arrow({ step: { label, onPress }, icon }: { step: Step; icon: 'chevron-back' | 'chevron-forward' }) {
  return <View style={styles.arrow}>{onPress ? <IconButton icon={icon} accessibilityLabel={label} onPress={onPress} /> : null}</View>;
}

/** How far back and ahead the months go when the page does not say. */
const YEARS_BACK = 3;

type Props = { label?: string; value: string; onChange: (value: string) => void; min?: string; max?: string };

/** A month as YYYY-MM. `min` and `max` can be chosen too. Left out: three years back, and up to the next month of the company. */
export function HrMonthField({ label = 'Month', value, onChange, min, max }: Props) {
  const [open, setOpen] = useState(false);
  const thisMonth = companyToday().slice(0, 7);
  const first = min ?? addMonths(thisMonth, -12 * YEARS_BACK);
  const last = max ?? addMonths(thisMonth, 1);
  const to = (months: number) => () => onChange(addMonths(value, months));
  return (
    <>
      <HrStepper
        label={label}
        text={formatMonth(value)}
        back={{ label: 'The month before', onPress: value > first ? to(-1) : undefined }}
        on={{ label: 'The month after', onPress: value < last ? to(1) : undefined }}
        onOpen={() => setOpen(true)}
      />
      <SelectSheet visible={open} title={label} value={value} options={monthsBetween(first, last).map((month) => ({ value: month, label: formatMonth(month) }))} onSelect={onChange} onClose={() => setOpen(false)} />
    </>
  );
}

/** A day as YYYY-MM-DD, for a page that shows one day. In a form it is HrDateField. */
export function HrDayStepper({ label = 'Day', value, onChange, min, max }: Props) {
  const [open, setOpen] = useState(false);
  const to = (days: number) => () => onChange(addDays(value, days));
  function onPicked(event: DateTimePickerEvent, date?: Date) {
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'set' && date) onChange(toDateString(date));
  }
  return (
    <>
      <HrStepper
        label={label}
        text={formatDay(value)}
        back={{ label: 'The day before', onPress: !min || value > min ? to(-1) : undefined }}
        on={{ label: 'The day after', onPress: !max || value < max ? to(1) : undefined }}
        onOpen={() => setOpen(true)}
      />
      {open ? <DateTimePicker mode="date" value={fromDateString(value) ?? new Date()} minimumDate={min ? fromDateString(min) : undefined} maximumDate={max ? fromDateString(max) : undefined} onChange={onPicked} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  arrow: { width: 44 },
  now: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  text: { fontSize: typography.size.md, fontWeight: '600', color: colors.text, textAlign: 'center' },
});
