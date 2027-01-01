import { HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormProblem, HrFormSheet } from '@/components/hr/HrForm';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { useHrForm } from '@/hooks/use-hr-form';
import { daysText } from '@/lib/hr/leave-text';
import { overHint, typedOver, yearName, YEAR_WORDS, yoursText, type CarriedOver, type Ending, type LeaveYear } from '@/lib/hr/leave-year';

/** Another number than the one by the rules. Nothing is sent: it goes with the yes to the year. */
export function HrCarriedOverSheet({ line, now, onSave, onClose }: { line: Ending; now: CarriedOver | undefined; onSave: (change: CarriedOver | null) => void; onClose: () => void }) {
  const form = useHrForm({ start: { days: String(now?.carriedOver ?? line.carriedOver), reason: now?.reason ?? '' }, isTakenOnce: true });
  const { title, label, save } = YEAR_WORDS.CHANGE;
  async function use() {
    const { wrong, change } = typedOver(line, form.values);
    if (await form.submit(wrong, async () => undefined)) onSave(change);
  }
  return (
    <HrFormSheet title={title} subtitle={`${line.person.name}, ${line.type.name}: ${daysText(line.left)} left`} form={form} label={save} onSave={() => void use()} onClose={onClose}>
      <HrTextField label={label} keyboardType="decimal-pad" autoComplete="off" hint={overHint(line)} {...form.field('days')} />
      <HrReasonField hint="Required. It stands in the change history." {...form.field('reason')} />
    </HrFormSheet>
  );
}

/** The yes to a year, for everybody. `form`: that of the page, which has the changed numbers. */
export function HrConfirmYearSheet({ year, changes, form, onConfirm, onClose }: { year: LeaveYear; changes: number; form: Parameters<typeof HrFormProblem>[0]['form']; onConfirm: () => void; onClose: () => void }) {
  const { follows, save } = YEAR_WORDS.CONFIRM;
  return (
    <HrSheet
      title={`Confirm the leave year ${yearName(year)}?`}
      busy={form.sending}
      endIsNew={form.changed ?? form.problem.window}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={form.sending} onPress={onClose} />
          <Button label={save} size="sm" loading={form.sending} onPress={onConfirm} />
        </>
      }
    >
      <HrSheetText>{follows}</HrSheetText>
      <HrSheetText>{yoursText(changes)}</HrSheetText>
      <HrFormProblem form={form} />
    </HrSheet>
  );
}
