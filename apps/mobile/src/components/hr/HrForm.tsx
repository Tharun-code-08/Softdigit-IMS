import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HrSheetText } from '@/components/hr/HrSheet';
import { FormPage } from '@/components/kit/FormPage';
import { FormSheet } from '@/components/kit/FormSheet';
import { Button, KeyboardAvoider } from '@/components/ui';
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
    <FormPage
      form={form}
      foot={
        <>
          <HrFormProblem form={form} />
          {marks ? <HrSheetText tone="problem">{marks}</HrSheetText> : null}
          <Button label={label} variant={danger ? 'danger' : 'primary'} loading={form.sending} disabled={disabled || form.reading} onPress={onSave} />
        </>
      }
    >
      {children}
    </FormPage>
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
  return (
    <FormSheet
      title={title}
      subtitle={subtitle}
      form={form}
      endIsNew={form.changed ?? (form.problem.window || endIsNew)}
      problem={marksText(form)}
      onClose={onClose}
      isRow
      foot={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={form.sending} onPress={() => void form.close(onClose)} />
          <Button label={label} variant={danger ? 'danger' : 'primary'} size="sm" loading={form.sending} disabled={disabled || form.reading} onPress={onSave} />
        </>
      }
    >
      {children}
      <HrFormProblem form={form} />
    </FormSheet>
  );
}

const styles = StyleSheet.create({
  problem: { gap: spacing.sm },
  area: { gap: spacing.md },
  // To both edges of a page with the usual room around it.
  foot: { gap: spacing.sm, marginHorizontal: -spacing.base, paddingHorizontal: spacing.base, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.card },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing.sm },
});
