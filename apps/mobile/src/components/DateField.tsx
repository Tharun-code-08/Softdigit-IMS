import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { formatDate } from '@/lib/format';
import { colors } from '@/theme';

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
  /** For a date that can be left out: a button takes it out again. */
  onClear?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = fromDateString(value);

  function onPicked(event: DateTimePickerEvent, date?: Date) {
    // Android closes the dialog itself; iOS shows it inline until dismissed.
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'set' && date) onChange(toDateString(date));
  }

  return (
    <View style={styles.field}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.row}>
        <Pressable
          onPress={() => setOpen(true)}
          style={({ pressed }) => [styles.box, error ? styles.boxError : null, pressed && styles.boxPressed]}
          accessibilityRole="button"
          accessibilityLabel={`${label ?? 'Date'}: ${selected ? format(value) : 'not chosen'}`}
          accessibilityHint="Opens a calendar"
        >
          <Text style={[styles.value, !selected && styles.placeholder]} numberOfLines={1}>
            {selected ? format(value) : placeholder}
          </Text>
          <Ionicons name="calendar-outline" size={18} color={colors.muted} />
        </Pressable>
        {onClear && selected ? <ClearButton label={label ?? 'Date'} onPress={onClear} /> : null}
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

const styles = StyleSheet.create({
  field: { marginBottom: 12 },
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  box: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    backgroundColor: colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  boxPressed: { borderColor: colors.primary },
  boxError: { borderColor: colors.danger },
  value: { flex: 1, fontSize: 16, color: colors.text },
  placeholder: { color: colors.muted },
  error: { fontSize: 12, color: colors.danger, marginTop: 4 },
  hint: { fontSize: 12, color: colors.muted, marginTop: 4 },
  clear: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10 },
  clearPressed: { backgroundColor: colors.pressed },
  clearText: { fontSize: 14, fontWeight: '600', color: colors.primaryText },
});
