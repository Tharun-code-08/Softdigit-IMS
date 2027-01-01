import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { ClearButton, DateField, fromDateString } from '@/components/DateField';
import { Input, type InputProps } from '@/components/ui';
import { companyToday } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { typedAmount } from '@/lib/hr/money-field';
import { rupees } from '@/lib/hr/payroll-format';
import { colors, radius, spacing, typography } from '@/theme';

/** The fields of HR. Each takes `value`, `onChange` and `error`, as `form.field(name)` of hooks/use-hr-form gives them. */

/** The server takes no longer reason. */
const MOST_LETTERS = 500;

type TextProps = Omit<InputProps, 'value' | 'onChange' | 'onChangeText' | 'error'> & { value: string; onChange: (value: string) => void; error?: string };
export const HrTextField = ({ onChange, ...rest }: TextProps) => <Input {...rest} onChangeText={onChange} />;

/** Why HR does something, or what the person is to read. */
export function HrReasonField({ label = 'Reason', hint, value, onChange, error }: { label?: string; hint: string; value: string; onChange: (value: string) => void; error?: string }) {
  return <HrTextField label={label} hint={hint} value={value} onChange={onChange} error={error} maxLength={MOST_LETTERS} multiline />;
}

/** An amount in rupees, as it is typed. What is sent is `amountOf` of it (lib/hr/money-field). */
export function HrMoneyField({ label, value, onChange, hint, error }: { label: string; value: string; onChange: (value: string) => void; hint?: string; error?: string }) {
  const amount = /\d/.test(value) ? `${rupees(value)}.` : 'Rupees.';
  return <HrTextField label={label} value={value} onChange={(text) => onChange(typedAmount(text))} keyboardType="decimal-pad" placeholder="0" error={error} hint={hint ? `${amount} ${hint}` : amount} />;
}

type DateProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  /** Where the calendar opens while nothing is chosen. Left out: today, or the nearest day that can be chosen. */
  start?: string;
  /** It can be left out: a button takes the day out again. */
  isOptional?: boolean;
  hint?: string;
  error?: string;
};
/** A day, as YYYY-MM-DD. `min` and `max` are days of the company, which can be another one than that of this phone. */
export function HrDateField({ label, value, onChange, min, max, start, isOptional = false, hint, error }: DateProps) {
  const today = companyToday();
  const nearest = min && today < min ? min : max && today > max ? max : today;
  return (
    <DateField
      label={label}
      value={value}
      onChange={onChange}
      minimumDate={min ? fromDateString(min) : undefined}
      maximumDate={max ? fromDateString(max) : undefined}
      start={fromDateString(start ?? nearest)}
      format={formatDay}
      hint={hint}
      error={error}
      onClear={isOptional ? () => onChange('') : undefined}
    />
  );
}

const two = (value: number) => String(value).padStart(2, '0');
/** The clock of the phone's picker. Only its hours and minutes count, so the day is one without a change of the clocks. */
const onTheClock = (time: string) => new Date(2000, 0, 1, Number(time.slice(0, 2)), Number(time.slice(3)));

/**
 * A time by the clocks of the company, as HH:MM. Empty means that it was not entered, so it can be taken out again. `start`:
 * where the picker stands while it is empty.
 */
export function HrTimeField({ label, value, start, onChange, hint, error }: { label: string; value: string; start: string; onChange: (value: string) => void; hint?: string; error?: string }) {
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
        {value ? <ClearButton label={label} onPress={() => onChange('')} /> : null}
      </View>
      <Below hint={hint} error={error} />
      {open ? <DateTimePicker mode="time" is24Hour value={onTheClock(value || start)} onChange={onPicked} /> : null}
    </View>
  );
}

/** Yes or no, with what a yes means. */
export function HrYesNoField({ label, hint, value, onChange, disabled = false, error }: { label: string; hint?: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean; error?: string }) {
  return (
    <View style={styles.field}>
      <Pressable onPress={() => onChange(!value)} disabled={disabled} style={({ pressed }) => [styles.yesNo, pressed && styles.pressed]} accessibilityRole="switch" accessibilityState={{ checked: value, disabled }} accessibilityLabel={label} accessibilityHint={hint}>
        <View style={styles.words}>
          <Text style={styles.title}>{label}</Text>
          {hint ? <Text style={styles.hint}>{hint}</Text> : null}
        </View>
        {/* The whole row is the switch for a screen reader. */}
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: colors.primary, false: colors.border }} />
        </View>
      </Pressable>
      <Below error={error} />
    </View>
  );
}

export type HrChoice<T extends string> = { value: T; title: string; body?: string };
/** One of a few, each with what it means: the choice cards of the website. A longer list is a SelectField. `''`: nothing is chosen yet. */
export function HrChoiceField<T extends string>({ label, value, onChange, choices, disabled = false, error }: { label?: string; value: T | ''; onChange: (value: T) => void; choices: readonly HrChoice<T>[]; disabled?: boolean; error?: string }) {
  return (
    <View style={styles.field}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.choices} accessibilityRole="radiogroup">
        {choices.map((choice) => {
          const isOn = choice.value === value;
          return (
            <Pressable
              key={choice.value}
              onPress={() => onChange(choice.value)}
              disabled={disabled}
              style={({ pressed }) => [styles.choice, isOn && styles.chosen, pressed && !isOn && styles.pressed]}
              accessibilityRole="radio"
              accessibilityState={{ checked: isOn, disabled }}
            >
              <Ionicons name={isOn ? 'radio-button-on' : 'radio-button-off'} size={20} color={isOn ? colors.primary : colors.muted} />
              <View style={styles.words}>
                <Text style={styles.title}>{choice.title}</Text>
                {choice.body ? <Text style={styles.hint}>{choice.body}</Text> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
      <Below error={error} />
    </View>
  );
}

/** What is wrong with a field, or what helps with it. */
function Below({ hint, error }: { hint?: string; error?: string }) {
  if (error) return <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>;
  return hint ? <Text style={[styles.hint, styles.below]}>{hint}</Text> : null;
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
  yesNo: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, borderRadius: radius.md },
  words: { flex: 1, gap: 2 },
  title: { fontSize: typography.size.base, lineHeight: 20, fontWeight: '600', color: colors.text },
  choices: { gap: spacing.sm },
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.card },
  chosen: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  pressed: { backgroundColor: colors.pressed },
  hint: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted },
  below: { marginTop: spacing.xs },
  error: { fontSize: typography.size.xs, color: colors.danger, marginTop: spacing.xs },
});
