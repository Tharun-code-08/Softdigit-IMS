import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button, KeyboardAvoider, Screen } from '@/components/ui';
import type { useHrForm } from '@/hooks/use-hr-form';
import { colors, spacing } from '@/theme';

/** A form of HR as a page or as a window, for hooks/use-hr-form. */
type Form = Pick<ReturnType<typeof useHrForm>, 'values' | 'problem' | 'changed' | 'unknown' | 'sending' | 'reading' | 'readProblem' | 'reload' | 'close'>;

type Props = {
  form: Form;
  /** The button that saves. */
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onSave: () => void;
  children: ReactNode;
};

/** A field that is marked can be out of sight, so the button says it too. */
const marksText = ({ changed, problem }: Form): string | undefined =>
  !changed && !problem.window && Object.keys(problem.fields).length > 0 ? 'Look at the fields that are marked in red.' : undefined;

/** Why it was not saved. When somebody else has changed the record, "Reload" takes in theirs under what is typed. */
export function HrFormProblem({ form: { problem, changed, unknown, reading, readProblem, reload } }: { form: Form }) {
  if (!changed) return problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null;
  return (
    <View style={styles.problem}>
      <HrSheetText tone="problem">{`${changed} ${unknown ? 'That can be your own change, for which no answer came back.' : 'Nothing was saved.'} ${reload ? 'Reload to see it. What you typed stays.' : 'Close this and open it again to see it.'}`}</HrSheetText>
      {readProblem ? <HrSheetText tone="problem">{readProblem}</HrSheetText> : null}
      {reload ? <Button label="Reload" variant="secondary" size="sm" fullWidth={false} loading={reading} onPress={() => void reload()} /> : null}
    </View>
  );
}

/** The page of a form. The button stays in reach above the keyboard, with what is wrong right over it. */
export function HrFormPage({ form, label, danger = false, disabled = false, onSave, children }: Props) {
  const marks = marksText(form);
  return (
    <Screen
      // The list of the staff and the window for the code take the keyboard: looked at again each time the form is drawn.
      resetKey={form.values}
      footer={
        <>
          <HrFormProblem form={form} />
          {marks ? <HrSheetText tone="problem">{marks}</HrSheetText> : null}
          <Button label={label} variant={danger ? 'danger' : 'primary'} loading={form.sending} disabled={disabled || form.reading} onPress={onSave} />
        </>
      }
    >
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">{children}</ScrollView>
    </Screen>
  );
}

/** The same inside a page that has its Screen already, such as below the gate of payroll, and for more than one button. `buttons`: left out, the form has nothing to save. */
export function HrFormArea({ form, buttons, children }: { form: Form; buttons?: ReactNode; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const marks = marksText(form);
  return (
    <KeyboardAvoider resetKey={form.values}>
      <ScrollView contentContainerStyle={[styles.area, { paddingBottom: (buttons ? 0 : insets.bottom) + spacing.xl }]} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      {buttons ? (
        <View style={[styles.foot, { paddingBottom: insets.bottom + spacing.md }]}>
          <HrFormProblem form={form} />
          {marks ? <HrSheetText tone="problem">{marks}</HrSheetText> : null}
          <View style={styles.buttons}>{buttons}</View>
        </View>
      ) : null}
    </KeyboardAvoider>
  );
}

type SheetProps = Props & {
  title: string;
  subtitle?: string;
  /** What came to stand below the fields, such as what a change would take: it scrolls into view. */
  endIsNew?: string;
  onClose: () => void;
};

/** The window of a form, over the page it was opened from. */
export function HrFormSheet({ title, subtitle, form, label, danger = false, disabled = false, endIsNew = '', onSave, onClose, children }: SheetProps) {
  const close = () => void form.close(onClose);
  return (
    <HrSheet
      title={title}
      subtitle={subtitle}
      busy={form.sending}
      endIsNew={form.changed ?? (form.problem.window || endIsNew)}
      problem={marksText(form)}
      onClose={close}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={form.sending} onPress={close} />
          <Button label={label} variant={danger ? 'danger' : 'primary'} size="sm" loading={form.sending} disabled={disabled || form.reading} onPress={onSave} />
        </>
      }
    >
      {children}
      <HrFormProblem form={form} />
    </HrSheet>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: spacing.xl },
  problem: { gap: spacing.sm },
  area: { gap: spacing.md },
  // To both edges of a page with the usual room around it.
  foot: { gap: spacing.sm, marginHorizontal: -spacing.base, paddingHorizontal: spacing.base, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.card },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing.sm },
});
