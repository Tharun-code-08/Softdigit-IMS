import { StyleSheet, Text, View } from 'react-native';
import { FieldInput } from '@/components/FieldInput';
import { Muted } from '@/components/ui';
import { fieldKey, fieldProblem, isReferenceField, type FieldAnswer, type HeldField } from '@/lib/assistant-fields';
import { CARD_WORDS } from '@/lib/assistant-words';
import { colors, radius, spacing, typography } from '@/theme';

export { Chip } from '@/components/FieldInput';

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
            {isReferenceField(field) ? null : <FieldInput field={field} value={entry.value} disabled={disabled} hasLabel={field.type === 'select'} placeholder={CARD_WORDS.choose} onChange={(value) => onChange(key, value)} />}
            {problem ? <Text style={styles.problem} accessibilityLiveRegion="polite">{problem}</Text> : null}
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
});
