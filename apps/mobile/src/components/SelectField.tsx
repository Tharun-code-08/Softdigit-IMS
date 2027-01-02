import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMarkedSpot } from '@/components/kit/MarkedSpots';
import { SelectSheet, type SelectOption } from '@/components/SelectSheet';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * A labelled dropdown, like the web's select: the label above, the chosen option in a box, a sheet of options on
 * tap. Looks like DateField so a form's fields line up. An empty value shows the placeholder.
 */
export function SelectField({
  label,
  value,
  options,
  onChange,
  placeholder = 'Choose',
  required,
  disabled,
  hint,
  error,
  title,
}: {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  hint?: string;
  error?: string | null;
  /** The sheet's heading; the label by default. */
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((o) => o.value === value);
  const spot = useMarkedSpot(Boolean(error));
  return (
    <View ref={spot} collapsable={false} style={styles.field}>
      <Text style={styles.label}>{required ? `${label} *` : label}</Text>
      <Pressable
        onPress={() => setOpen(true)}
        disabled={disabled}
        style={({ pressed }) => [styles.box, error ? styles.boxError : null, pressed && styles.boxPressed, disabled && styles.boxDisabled]}
        accessibilityRole="button"
        accessibilityLabel={`${label}${required ? ', required' : ''}: ${chosen ? chosen.label : 'not chosen'}`}
        accessibilityHint="Opens a list to choose from"
        accessibilityState={{ disabled: !!disabled }}
      >
        <Text style={[styles.value, !chosen && styles.placeholder]}>
          {chosen ? chosen.label : placeholder}
        </Text>
        <Ionicons name="chevron-down" size={18} color={colors.muted} />
      </Pressable>
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
      <SelectSheet visible={open} title={title ?? label} options={options} value={value} onSelect={onChange} onClose={() => setOpen(false)} />
    </View>
  );
}

// The label, the height and the corners are those of Input (components/ui), so that the fields of a form line up.
const styles = StyleSheet.create({
  field: { marginBottom: spacing.md },
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  box: {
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
});
