import { useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { ClearButton, DateField, fromDateString } from '@/components/DateField';
import { useMarkedSpot } from '@/components/kit/MarkedSpots';
import { SelectField } from '@/components/SelectField';
import { Input, type InputProps } from '@/components/ui';
import { companyToday } from '@/lib/kit/clock';
import { formatDay } from '@/lib/kit/dates';
import { typedAmount } from '@/lib/kit/money-field';
import { rupees } from '@/lib/kit/rupees';
import { stateChoices } from '@/lib/kit/state-names';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * The fields of a form. Each takes `value`, `onChange`, `error` and `disabled`, as `form.field(name)` gives them:
 * `<DayField label="Order date" {...form.field('orderDate')} />`.
 */
type Common = {
  error?: string;
  /** The form is being sent, or cannot be changed. */
  disabled?: boolean;
};

/** The server takes no longer reason. */
const MOST_LETTERS = 500;

type TextProps = Omit<InputProps, 'value' | 'onChange' | 'onChangeText' | 'error'> & Common & { value: string; onChange: (value: string) => void };
export const TextField = ({ onChange, editable = true, disabled = false, ...rest }: TextProps) => <Input {...rest} editable={editable && !disabled} onChangeText={onChange} />;

/** Why something is done, or what somebody is to read about it. */
export function ReasonField({ label = 'Reason', hint, value, onChange, error, disabled }: Common & { label?: string; hint: string; value: string; onChange: (value: string) => void }) {
  return <TextField label={label} hint={hint} value={value} onChange={onChange} error={error} disabled={disabled} maxLength={MOST_LETTERS} multiline />;
}

/** An amount in rupees, as it is typed. What is sent is `amountOf` of it (lib/kit/money-field). */
export function MoneyField({ label, value, onChange, hint, error, disabled }: Common & { label: string; value: string; onChange: (value: string) => void; hint?: string }) {
  const amount = /\d/.test(value) ? `${rupees(value)}.` : 'Rupees.';
  return <TextField label={label} value={value} onChange={(text) => onChange(typedAmount(text))} keyboardType="decimal-pad" placeholder="0" error={error} disabled={disabled} hint={hint ? `${amount} ${hint}` : amount} />;
}

type DayProps = Common & {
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
};
/** A day, as YYYY-MM-DD. `min` and `max` are days of the company, which can be another one than that of this phone. */
export function DayField({ label, value, onChange, min, max, start, isOptional = false, hint, error, disabled }: DayProps) {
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
      disabled={disabled}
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
export function TimeField({ label, value, start, onChange, hint, error, disabled = false }: Common & { label: string; value: string; start: string; onChange: (value: string) => void; hint?: string }) {
  const [open, setOpen] = useState(false);
  const spot = useMarkedSpot(Boolean(error));

  function onPicked(event: DateTimePickerEvent, time?: Date) {
    // Android closes the dialog itself; iOS shows it inline until dismissed.
    if (Platform.OS === 'android') setOpen(false);
    if (event.type === 'set' && time) onChange(`${two(time.getHours())}:${two(time.getMinutes())}`);
  }

  return (
    <View ref={spot} collapsable={false} style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        <Pressable
          onPress={() => setOpen(true)}
          disabled={disabled}
          style={({ pressed }) => [styles.box, error ? styles.boxError : null, pressed && styles.boxPressed, disabled && styles.boxDisabled]}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${value || 'not entered'}`}
          accessibilityHint="Opens a clock"
          accessibilityState={{ disabled }}
        >
          <Text style={[styles.value, !value && styles.placeholder]}>{value || 'Choose a time'}</Text>
          <Ionicons name="time-outline" size={18} color={colors.muted} />
        </Pressable>
        {value && !disabled ? <ClearButton label={label} onPress={() => onChange('')} /> : null}
      </View>
      <Below hint={hint} error={error} />
      {open ? <DateTimePicker mode="time" is24Hour value={onTheClock(value || start)} onChange={onPicked} /> : null}
    </View>
  );
}

/** Yes or no, with what a yes means. */
export function YesNoField({ label, hint, value, onChange, disabled = false, error }: Common & { label: string; hint?: string; value: boolean; onChange: (value: boolean) => void }) {
  const spot = useMarkedSpot(Boolean(error));
  return (
    <View ref={spot} collapsable={false} style={styles.field}>
      <Pressable onPress={() => onChange(!value)} disabled={disabled} style={({ pressed }) => [styles.yesNo, pressed && styles.pressed]} accessibilityRole="switch" accessibilityState={{ checked: value, disabled }} accessibilityLabel={label} accessibilityHint={hint}>
        <View style={styles.words}>
          <Text style={styles.title}>{label}</Text>
          {hint ? <Text style={styles.hint}>{hint}</Text> : null}
        </View>
        {/* The whole row is the switch for a screen reader. */}
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: colors.primary, false: colors.fieldBorder }} />
        </View>
      </Pressable>
      <Below error={error} />
    </View>
  );
}

export type Choice<T extends string> = { value: T; title: string; body?: string };
/** One of a few, each with what it means: the choice cards of the website. A longer list is a SelectField. `''`: nothing is chosen yet. */
export function ChoiceField<T extends string>({ label, value, onChange, choices, disabled = false, error }: Common & { label?: string; value: T | ''; onChange: (value: T) => void; choices: readonly Choice<T>[] }) {
  const spot = useMarkedSpot(Boolean(error));
  return (
    <View ref={spot} collapsable={false} style={styles.field}>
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

/** The state of an address, by its name. */
export function StateField({ label = 'State', value, onChange, hint, error, disabled }: Common & { label?: string; value: string; onChange: (value: string) => void; hint?: string }) {
  return <SelectField label={label} value={value} onChange={onChange} options={stateChoices(value)} placeholder="Choose the state" hint={hint} error={error} disabled={disabled} />;
}

/** Around what is no field of its own, such as the search for a customer: it shows what is wrong, and can be scrolled to. */
export function MarkedGroup({ error, children }: { error?: string; children: ReactNode }) {
  const spot = useMarkedSpot(Boolean(error));
  return (
    <View ref={spot} collapsable={false}>
      {children}
      <Below error={error} />
    </View>
  );
}

/** What is wrong with a field, or what helps with it. */
function Below({ hint, error }: { hint?: string; error?: string }) {
  if (error) return <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text>;
  return hint ? <Text style={[styles.hint, styles.below]}>{hint}</Text> : null;
}

// The label, the height and the corners are those of Input (components/ui), so that the fields of a form line up.
const styles = StyleSheet.create({
  field: { marginBottom: spacing.md },
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  box: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  boxPressed: { borderColor: colors.primary },
  boxError: { borderColor: colors.danger },
  boxDisabled: { opacity: 0.6 },
  value: { flex: 1, fontSize: typography.size.md, color: colors.text },
  placeholder: { color: colors.muted },
  yesNo: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, borderRadius: radius.md },
  words: { flex: 1, gap: 2 },
  title: { fontSize: typography.size.base, lineHeight: 20, fontWeight: '600', color: colors.text },
  choices: { gap: spacing.sm },
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, padding: spacing.md, borderWidth: 1, borderColor: colors.fieldBorder, borderRadius: radius.md, backgroundColor: colors.card },
  chosen: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  pressed: { backgroundColor: colors.pressed },
  hint: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted },
  below: { marginTop: spacing.xs },
  error: { fontSize: typography.size.xs, color: colors.danger, marginTop: spacing.xs },
});
