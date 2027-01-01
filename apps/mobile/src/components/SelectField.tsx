import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SelectSheet, type SelectOption } from '@/components/SelectSheet';
import { colors } from '@/theme';

/**
 * A labelled dropdown, like the web's select: the label above, the chosen option in a box, a sheet of options on
 * tap. Looks like DateField so a form's fields line up. An empty value shows the placeholder.
 */
export function SelectField({
  label,
  value,
  options,
  onChange,
  placeholder = 'Select',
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
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{required ? `${label} *` : label}</Text>
      <Pressable
        onPress={() => setOpen(true)}
        disabled={disabled}
        style={({ pressed }) => [styles.box, error ? styles.boxError : null, pressed && styles.boxPressed, disabled && styles.boxDisabled]}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${chosen ? chosen.label : 'not chosen'}`}
        accessibilityHint="Opens a list to choose from"
        accessibilityState={{ disabled: !!disabled }}
      >
        <Text style={[styles.value, !chosen && styles.placeholder]} numberOfLines={1}>
          {chosen ? chosen.label : placeholder}
        </Text>
        <Ionicons name="chevron-down" size={18} color={colors.muted} />
      </Pressable>
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
      <SelectSheet visible={open} title={title ?? label} options={options} value={value} onSelect={onChange} onClose={() => setOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { marginBottom: 12 },
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginBottom: 4 },
  box: {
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
  boxDisabled: { opacity: 0.6 },
  value: { flex: 1, fontSize: 16, color: colors.text },
  placeholder: { color: colors.muted },
  error: { fontSize: 12, color: colors.danger, marginTop: 4 },
  hint: { fontSize: 12, color: colors.muted, marginTop: 4 },
});
