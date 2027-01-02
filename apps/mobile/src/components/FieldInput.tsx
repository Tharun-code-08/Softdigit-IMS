import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DateField } from '@/components/DateField';
import { useMarkedSpot } from '@/components/kit/MarkedSpots';
import { SelectField } from '@/components/SelectField';
import { Button, Input } from '@/components/ui';
import type { FieldAnswer } from '@/lib/assistant-fields';
import { colors, radius, spacing, typography } from '@/theme';

/** One choice among a few, as chips. */
export function Chip({ label, selected, onPress, disabled }: { label: string; selected: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.chip, selected && styles.chipOn, disabled && styles.off]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled: !!disabled }}
    >
      <Text style={[styles.chipText, selected && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

/** More options than this stand in a window, so that they do not fill the form. */
const MOST_CHIPS = 6;

/** A field of the company's own, of one of the six kinds: text, number, date, yes or no, one choice, several choices. */
export function FieldInput({ field, value, onChange, disabled = false, hasLabel = true, isRequired = false, error, placeholder = 'Choose', maxLength, folds = false, onClear }: {
  field: { label: string; type: string; options?: readonly { value: string; label: string }[] };
  value: FieldAnswer | null | undefined;
  onChange: (value: FieldAnswer) => void;
  disabled?: boolean;
  /** False where the label stands above it already. */
  hasLabel?: boolean;
  isRequired?: boolean;
  error?: string;
  placeholder?: string;
  maxLength?: number;
  /** A long list of several choices goes into a window. */
  folds?: boolean;
  /** For a field that can be left out: takes the answer out again. */
  onClear?: () => void;
}) {
  const { type, options = [] } = field;
  const text = typeof value === 'string' ? value : '';
  const label = isRequired ? `${field.label} *` : field.label;
  const given = { disabled, error };

  if (type === 'select') {
    return (
      <View>
        <SelectField label={field.label} required={isRequired} value={text} options={[...options]} onChange={onChange} placeholder={placeholder} {...given} />
        {onClear && text && !disabled ? <Clear about={field.label} onPress={onClear} /> : null}
      </View>
    );
  }
  if (type === 'date') return <DateField label={hasLabel ? label : undefined} value={text} onChange={onChange} onClear={onClear} {...given} />;
  if (type !== 'boolean' && type !== 'multiselect') {
    return <Input label={hasLabel ? label : undefined} value={text} onChangeText={onChange} editable={!disabled} keyboardType={type === 'number' ? 'numeric' : 'default'} accessibilityLabel={field.label} error={error} maxLength={maxLength} />;
  }

  const chosen = Array.isArray(value) ? value : [];
  const isLong = folds && options.length > MOST_CHIPS;
  const without = (one: string) => chosen.filter((other) => other !== one);
  return (
    <Group label={hasLabel ? label : undefined} error={error}>
      {type === 'boolean' ? (
        <View style={styles.chips}>
          <Chip label="Yes" selected={value === true} disabled={disabled} onPress={() => onChange(true)} />
          <Chip label="No" selected={value === false} disabled={disabled} onPress={() => onChange(false)} />
          {onClear && typeof value === 'boolean' && !disabled ? <Clear about={field.label} onPress={onClear} /> : null}
        </View>
      ) : (
        <>
          <View style={styles.chips}>
            {options.filter((option) => !isLong || chosen.includes(option.value)).map((option) => (
              <Chip
                key={option.value}
                label={option.label}
                selected={chosen.includes(option.value)}
                disabled={disabled}
                onPress={() => onChange(chosen.includes(option.value) ? without(option.value) : [...chosen, option.value])}
              />
            ))}
          </View>
          {isLong && !disabled ? <SelectField label="Add one" title={field.label} value="" options={options.filter((option) => !chosen.includes(option.value))} onChange={(one) => onChange([...chosen, one])} placeholder={placeholder} /> : null}
        </>
      )}
    </Group>
  );
}

/** What has no box of its own, with its label above and what is wrong below. */
function Group({ label, error, children }: { label?: string; error?: string; children: ReactNode }) {
  const spot = useMarkedSpot(Boolean(error));
  return (
    <View ref={spot} collapsable={false} style={label || error ? styles.group : undefined}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      {children}
      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
    </View>
  );
}

const Clear = ({ about, onPress }: { about: string; onPress: () => void }) => <Button label="Clear" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Clear ${about}`} onPress={onPress} />;

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { minHeight: 40, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.fieldBorder, backgroundColor: colors.card },
  chipOn: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  chipText: { color: colors.text, fontSize: typography.size.sm },
  chipTextOn: { color: colors.primaryText, fontWeight: typography.weight.semibold },
  off: { opacity: 0.5 },
  group: { marginBottom: spacing.md },
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  error: { fontSize: typography.size.xs, color: colors.danger, marginTop: spacing.xs },
});
