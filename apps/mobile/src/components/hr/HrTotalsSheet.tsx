import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { HrMoneyField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { readPersonTotals } from '@/hooks/use-hr-pay-opening';
import { describeError } from '@/lib/errors';
import { formatMonth } from '@/lib/hr/dates';
import { PAY_HIDDEN_NOTE } from '@/lib/hr/employee-record';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { isTax, NOT_TAKEN, readTotals, TOTALS_GONE, TOTALS_WORDS, totalsRequest, totalsStart, type OpeningTotals, type PersonTotals, type TotalsField, type TotalsForm } from '@/lib/hr/totals-form';
import { spacing } from '@/theme';

/** What the window was opened with. The page keeps it, as the person can be gone from the list before the window has said why. */
export type OpenTotals = Pick<OpeningTotals, 'firstMonth' | 'columns'> & { person: PersonTotals };

/** The opening totals of one person. `isGone`: the newest list does not have the person any more. */
export function HrTotalsSheet({ open: { person, firstMonth, columns }, isGone, sender, onClose }: { open: OpenTotals; isGone: boolean; sender: HrSender; onClose: () => void }) {
  const { employee: { id, name } } = person;
  const form = useHrForm<TotalsForm>({ start: totalsStart(person), isTakenOnce: true, read: async () => totalsStart(await readPersonTotals(id, firstMonth)), fields: columns.map(({ field }) => field) });
  const [isHidden, setHidden] = useState(false);

  async function save() {
    const isSaved = await form.submit(readTotals(form.values, columns).wrong, async () => {
      try {
        const sent = await sender.send<PersonTotals>([id], totalsRequest(id, firstMonth, form.values, columns));
        if (!sent) return STILL_SENDING;
      } catch (error) {
        if (describeError(error).code === 'PAY_HIDDEN') setHidden(true);
        throw error;
      }
    });
    if (!isSaved) return;
    showToast(TOTALS_WORDS.done);
    onClose();
  }

  // The Owner has hidden this pay while the window was open, so its amounts go too.
  if (isHidden || isGone) {
    return (
      <HrSheet title="Opening totals" subtitle={name} onClose={onClose} footer={<Button label="Close" size="sm" onPress={onClose} />}>
        <HrSheetText tone="problem">{isHidden ? PAY_HIDDEN_NOTE : TOTALS_GONE}</HrSheetText>
      </HrSheet>
    );
  }
  return (
    <HrFormSheet title="Opening totals" subtitle={`${name}, before ${formatMonth(firstMonth)}`} form={form} label="Save" disabled={sender.busy} onSave={() => void save()} onClose={onClose}>
      {columns.map(({ field, name: label, about }) => <AmountField key={field} field={field} label={label} about={about} {...form.field(field)} />)}
    </HrFormSheet>
  );
}

/** A half-year of professional tax also has words for 0, which no number pad can type. */
function AmountField({ field, label, about, value, onChange, error }: { field: TotalsField; label: string; about: string; value: string; onChange: (value: string) => void; error?: string }) {
  const amount = <HrMoneyField label={label} hint={about} value={value} onChange={onChange} error={error} />;
  if (!isTax(field) || value === NOT_TAKEN) return amount;
  return (
    <View>
      {amount}
      <View style={styles.button}><Button label={NOT_TAKEN} variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`${NOT_TAKEN}: ${label}`} onPress={() => onChange(NOT_TAKEN)} /></View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Close to the field it belongs to.
  button: { marginTop: -spacing.sm, marginBottom: spacing.md },
});
