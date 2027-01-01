import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DateField } from '@/components/DateField';
import { SelectField } from '@/components/SelectField';
import { Input, Muted } from '@/components/ui';
import { fieldKey, fieldProblem, isReferenceField, type FieldAnswer, type HeldField } from '@/lib/assistant-fields';
import { CARD_WORDS } from '@/lib/assistant-words';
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

function Answer({ entry, disabled, onChange }: { entry: HeldField; disabled: boolean; onChange: (value: FieldAnswer) => void }) {
  const { field, value } = entry;
  const text = typeof value === 'string' ? value : '';
  if (isReferenceField(field)) return null;
  if (field.type === 'boolean') {
    return (
      <View style={styles.chips}>
        <Chip label={CARD_WORDS.yes} selected={value === true} disabled={disabled} onPress={() => onChange(true)} />
        <Chip label={CARD_WORDS.no} selected={value === false} disabled={disabled} onPress={() => onChange(false)} />
      </View>
    );
  }
  if (field.type === 'multiselect') {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <View style={styles.chips}>
        {(field.options ?? []).map((option) => (
          <Chip
            key={option.value}
            label={option.label}
            selected={chosen.includes(option.value)}
            disabled={disabled}
            onPress={() => onChange(chosen.includes(option.value) ? chosen.filter((v) => v !== option.value) : [...chosen, option.value])}
          />
        ))}
      </View>
    );
  }
  if (field.type === 'select') {
    return <SelectField label={field.label} value={text} options={field.options ?? []} onChange={onChange} placeholder={CARD_WORDS.choose} disabled={disabled} />;
  }
  if (field.type === 'date') return <DateField value={text} onChange={onChange} />;
  return (
    <Input
      value={text}
      onChangeText={onChange}
      editable={!disabled}
      keyboardType={field.type === 'number' ? 'numeric' : 'default'}
      accessibilityLabel={field.label}
    />
  );
}

/** The company's own required fields, asked for on the draft card when an approval came back for want of them. */
export function MissingFields({ held, disabled, onChange }: { held: HeldField[]; disabled: boolean; onChange: (key: string, value: FieldAnswer) => void }) {
  return (
    <View style={styles.box}>
      <Text style={styles.title}>{CARD_WORDS.fieldsTitle}</Text>
      {held.map((entry) => {
        const { field } = entry;
        const key = fieldKey(field);
        const problem = fieldProblem(entry) ?? field.message;
        return (
          <View key={key} style={styles.field}>
            {field.line !== undefined ? <Muted style={styles.small}>{CARD_WORDS.fieldForLine(field.line, field.lineName ?? '')}</Muted> : null}
            {field.type !== 'select' ? <Text style={styles.label}>{field.label}</Text> : null}
            {field.line === undefined && field.records > 1 ? <Muted style={styles.small}>{CARD_WORDS.fieldForAll(field.records)}</Muted> : null}
            <Answer entry={entry} disabled={disabled} onChange={(value) => onChange(key, value)} />
            {problem ? <Text style={styles.problem}>{problem}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: spacing.sm, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  title: { color: colors.text, fontSize: typography.size.base, fontWeight: typography.weight.semibold },
  field: { gap: spacing.xs },
  label: { color: colors.text, fontSize: typography.size.sm, fontWeight: typography.weight.semibold },
  small: { fontSize: typography.size.xs },
  problem: { color: colors.danger, fontSize: typography.size.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { minHeight: 40, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  chipOn: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  chipText: { color: colors.text, fontSize: typography.size.sm },
  chipTextOn: { color: colors.primaryText, fontWeight: typography.weight.semibold },
  off: { opacity: 0.5 },
});
