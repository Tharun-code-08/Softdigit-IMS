import { StyleSheet, View } from 'react-native';
import { HrTextField } from '@/components/hr/HrFields';
import { Button, type InputProps } from '@/components/ui';
import { FORM_TEXT, savedNumberText } from '@/lib/hr/employee-form-text';
import { spacing } from '@/theme';

/** So that no keyboard and no password manager keeps what is typed. */
export const NOT_KEPT = { autoCorrect: false, spellCheck: false, autoComplete: 'off', importantForAutofill: 'no' } as const satisfies InputProps;

/** For a number that is saved encrypted. Only a new one is typed here; the saved one stands masked below the field. */
export function HrNumberField({ label, saved, isRemoved, onToggle, ...field }: Pick<InputProps, 'placeholder' | 'keyboardType' | 'autoCapitalize' | 'maxLength'> & {
  label: string;
  /** Masked. */
  saved?: string | null;
  isRemoved: boolean;
  value: string;
  error?: string;
  onChange: (value: string) => void;
  /** Removes the saved number with the next save, or keeps it after all. */
  onToggle: () => void;
}) {
  const action = isRemoved ? FORM_TEXT.keepNumber : FORM_TEXT.removeNumber;
  return (
    <View>
      <HrTextField label={label} hint={saved ? (isRemoved ? FORM_TEXT.numberGoes : savedNumberText(saved)) : undefined} {...NOT_KEPT} {...field} />
      {saved && !field.value ? <View style={styles.button}><Button label={action} variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`${action}: ${label}`} onPress={onToggle} /></View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Close to the field it belongs to.
  button: { marginTop: -spacing.sm, marginBottom: spacing.md },
});
