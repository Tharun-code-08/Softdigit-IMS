import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { DateField, fromDateString } from '@/components/DateField';
import { Input } from '@/components/ui';
import { formatDay } from '@/lib/hr/dates';
import { colors, radius, spacing, typography } from '@/theme';

/** The server takes no longer reason. */
const MOST_LETTERS = 500;

/** Why HR does something, or what the person is to read. */
export function HrReasonField({ label = 'Reason', hint, value, onChange, error }: { label?: string; hint: string; value: string; onChange: (value: string) => void; error?: string }) {
  return <Input label={label} hint={hint} value={value} onChangeText={onChange} error={error} maxLength={MOST_LETTERS} multiline />;
}

/** A day, as YYYY-MM-DD. `min` and `max` are days of the company, which can be another one than that of this phone. */
export function HrDateField({ label, value, onChange, min, max, error }: { label: string; value: string; onChange: (value: string) => void; min?: string; max?: string; error?: string }) {
  return <DateField label={label} value={value} onChange={onChange} minimumDate={min ? fromDateString(min) : undefined} maximumDate={max ? fromDateString(max) : undefined} format={formatDay} error={error} />;
}

const two = (value: number) => String(value).padStart(2, '0');
/** The clock of the phone's picker. Only its hours and minutes count, so the day is one without a change of the clocks. */
const onTheClock = (time: string) => new Date(2000, 0, 1, Number(time.slice(0, 2)), Number(time.slice(3)));

/**
 * A time by the clocks of the company, as HH:MM. Empty means that it was not entered, so it can be taken out again. `start`:
 * where the picker stands while it is empty.
 */
export function HrTimeField({ label, value, start, onChange, error }: { label: string; value: string; start: string; onChange: (value: string) => void; error?: string }) {
  const [open, setOpen] = useState(false);

  function onPicked(event: DateTimePickerEvent, time?: Date) {
    // Android closes the dialog itself; iOS shows it inline until dismissed.
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'set' && time) onChange(`${two(time.getHours())}:${two(time.getMinutes())}`);
  }

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        <Pressable
          onPress={() => setOpen(true)}
          style={({ pressed }) => [styles.box, error ? styles.boxError : null, pressed && styles.boxPressed]}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${value || 'not entered'}`}
          accessibilityHint="Opens a clock"
        >
          <Text style={[styles.value, !value && styles.placeholder]}>{value || 'Choose a time'}</Text>
          <Ionicons name="time-outline" size={18} color={colors.muted} />
        </Pressable>
        {value ? (
          <Pressable onPress={() => onChange('')} style={({ pressed }) => [styles.clear, pressed && styles.clearPressed]} accessibilityRole="button" accessibilityLabel={`Clear: ${label}`}>
            <Text style={styles.clearText}>Clear</Text>
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
      {open ? <DateTimePicker mode="time" is24Hour value={onTheClock(value || start)} onChange={onPicked} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { marginBottom: spacing.md },
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.text, marginBottom: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  box: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  boxPressed: { borderColor: colors.primary },
  boxError: { borderColor: colors.danger },
  value: { flex: 1, fontSize: 16, color: colors.text },
  placeholder: { color: colors.muted },
  clear: { minHeight: 48, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.md },
  clearPressed: { backgroundColor: colors.pressed },
  clearText: { fontSize: typography.size.base, fontWeight: '600', color: colors.primaryText },
  error: { fontSize: typography.size.xs, color: colors.danger, marginTop: spacing.xs },
});
