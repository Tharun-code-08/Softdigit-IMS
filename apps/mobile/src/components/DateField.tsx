import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { useMarkedSpot } from '@/components/kit/MarkedSpots';
import { formatDate } from '@/lib/format';
import { colors, radius, spacing, typography } from '@/theme';

/** "YYYY-MM-DD" for a local date, without the UTC shift toISOString() causes. */
export function toDateString(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function fromDateString(value: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
}

/**
 * A date chosen from the system calendar instead of typed. The value stays a
 * "YYYY-MM-DD" string (what the API expects); empty means not chosen yet.
 */
export function DateField({
  label,
  value,
  onChange,
  placeholder = 'Choose a date',
  minimumDate,
  maximumDate,
  format = formatDate,
  start,
  hint,
  error,
  disabled = false,
  onClear,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minimumDate?: Date;
  maximumDate?: Date;
  /** How the chosen date is written. */
  format?: (value: string) => string;
  /** Where the calendar opens while nothing is chosen. */
  start?: Date;
  hint?: string;
  error?: string | null;
  disabled?: boolean;
  /** For a date that can be left out: a button takes it out again. */
  onClear?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = fromDateString(value);
  const spot = useMarkedSpot(Boolean(error));

  function onPicked(event: DateTimePickerEvent, date?: Date) {
    // Android closes the dialog itself; iOS shows it inline until dismissed.
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'set' && date) onChange(toDateString(date));
  }

  return (
    <View ref={spot} collapsable={false} style={styles.field}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.row}>
        <Pressable
          onPress={() => setOpen(true)}
          disabled={disabled}
          style={({ pressed }) => [styles.box, error ? styles.boxError : null, pressed && styles.boxPressed, disabled && styles.boxDisabled]}
          accessibilityRole="button"
          accessibilityLabel={`${label ?? 'Date'}: ${selected ? format(value) : 'not chosen'}`}
          accessibilityHint="Opens a calendar"
          accessibilityState={{ disabled }}
        >
          <Text style={[styles.value, !selected && styles.placeholder]}>
            {selected ? format(value) : placeholder}
          </Text>
          <Ionicons name="calendar-outline" size={18} color={colors.muted} />
        </Pressable>
        {onClear && selected && !disabled ? <ClearButton label={label ?? 'Date'} onPress={onClear} /> : null}
      </View>
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {open ? (
        <DateTimePicker
          mode="date"
          value={selected ?? start ?? minimumDate ?? new Date()}
          minimumDate={minimumDate}
          maximumDate={maximumDate}
          onChange={onPicked}
        />
      ) : null}
    </View>
  );
}

/** Beside a field of which the value can be taken out again. */
export function ClearButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.clear, pressed && styles.clearPressed]} accessibilityRole="button" accessibilityLabel={`Clear: ${label}`}>
      <Text style={styles.clearText}>Clear</Text>
    </Pressable>
  );
}

// The label, the height and the corners are those of Input (components/ui), so that the fields of a form line up.
const styles = StyleSheet.create({
  field: { marginBottom: spacing.md },
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  box: {
    flex: 1,
    minHeight: 48,
    paddingVertical: spacing.sm,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  boxPressed: { borderColor: colors.primary },
  boxError: { borderColor: colors.danger },
  boxDisabled: { opacity: 0.6 },
  value: { flex: 1, fontSize: typography.size.md, color: colors.text },
  placeholder: { color: colors.muted },
  error: { fontSize: typography.size.xs, color: colors.danger, marginTop: spacing.xs },
  hint: { fontSize: typography.size.xs, color: colors.muted, marginTop: spacing.xs },
  clear: { minHeight: 48, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.md },
  clearPressed: { backgroundColor: colors.pressed },
  clearText: { fontSize: typography.size.base, fontWeight: '600', color: colors.primaryText },
});
