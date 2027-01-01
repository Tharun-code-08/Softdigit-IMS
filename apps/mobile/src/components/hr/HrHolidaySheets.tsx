import { useState } from 'react';
import { HrCheckList } from '@/components/hr/HrCheckList';
import { HrChoiceField, HrDateField, HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrReasonAsked } from '@/hooks/use-hr-reason';
import { useHrWindow } from '@/hooks/use-hr-window';
import { companyToday } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { APPLIES_TO, holidayProblems, isOver, KINDS, REASON_MISSING, removeHolidayRequest, saveHolidayRequest, shopsToChoose, startHoliday, yearsAround, type HolidayForm } from '@/lib/hr/holiday-text';
import type { Holiday } from '@/lib/hr/roster-types';
import { HOLIDAY_WORDS } from '@/lib/hr/roster-words';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import type { ShopRef } from '@/lib/hr/shop-types';

/** The windows of the holidays. The website's roster/HolidayDialogs. */

/** The server takes no longer name. */
const MOST_LETTERS = 100;

/** A new holiday, or `holiday` with what is changed of it. `year`: the one the page shows. */
export function HrHolidaySheet({ holiday, year, shops, sender, onSaved, onClose }: {
  holiday: Holiday | null;
  year: number;
  /** The shops that are open now. */
  shops: readonly ShopRef[];
  sender: HrSender;
  /** With its day, which can lie in another year. */
  onSaved: (date: string) => void;
  onClose: () => void;
}) {
  const today = companyToday();
  const form = useHrForm<HolidayForm>({ start: startHoliday(holiday), isTakenOnce: true });
  const { asked: isReasonAsked, watch } = useHrReasonAsked();
  const { date, allShops, shopIds } = form.values;
  const needsReason = isReasonAsked || isOver(date, holiday, today);
  const [first, , last] = yearsAround(today);

  async function save() {
    const done = await form.submit(holidayProblems(form.values, needsReason), watch(async () => {
      if (!(await sender.send([holiday?.id ?? 'new holiday'], saveHolidayRequest(holiday, form.values, needsReason)))) return STILL_SENDING;
    }));
    if (!done) return;
    showToast('Holiday saved');
    onSaved(date);
  }

  return (
    <HrFormSheet title={holiday ? 'Edit holiday' : 'Add holiday'} subtitle={date.slice(0, 4) || String(year)} form={form} label={holiday ? 'Save' : 'Add holiday'} onSave={() => void save()} onClose={onClose}>
      <HrDateField label="Date" min={`${first}-01-01`} max={`${last}-12-31`} start={String(year) === today.slice(0, 4) ? undefined : `${year}-01-01`} {...form.field('date')} />
      <HrTextField label="Name" placeholder="Enter a name" maxLength={MOST_LETTERS} {...form.field('name')} />
      <HrChoiceField label="Kind" choices={KINDS} {...form.field('kind')} />
      {/* With the shops, so that a mark at them goes with them. */}
      <HrChoiceField label="Applies to" value={allShops ? 'all' : 'chosen'} onChange={(next) => form.set({ allShops: next === 'all', shopIds })} choices={APPLIES_TO} error={form.problem.fields.allShops} />
      {allShops ? null : <HrCheckList label="Shops" options={shopsToChoose(shops, holiday).map(({ id, name }) => ({ value: id, text: name }))} value={shopIds} onChange={(next) => form.set({ shopIds: next })} error={form.problem.fields.shopIds} />}
      {needsReason ? <HrReasonField hint={HOLIDAY_WORDS.reason} {...form.field('reason')} /> : null}
    </HrFormSheet>
  );
}

export function HrRemoveHolidaySheet({ holiday, sender, onClose }: { holiday: Holiday; sender: HrSender; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const { problem, sending, submit } = useHrWindow(['reason']);
  const { asked: isReasonAsked, watch } = useHrReasonAsked();
  const needsReason = isReasonAsked || holiday.past;

  const remove = () =>
    submit(needsReason && !reason.trim() ? { reason: REASON_MISSING } : {}, watch(async () => {
      if (!(await sender.send([holiday.id], removeHolidayRequest(holiday, needsReason ? reason.trim() : '')))) return STILL_SENDING;
      showToast('Holiday removed');
      onClose();
    }));

  return (
    <HrSheet
      title={`Remove ${holiday.name}?`}
      subtitle={formatDay(holiday.date)}
      busy={sending}
      endIsNew={problem.window || problem.fields.reason}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label="Remove" variant="danger" size="sm" loading={sending} onPress={() => void remove()} />
        </>
      }
    >
      <HrSheetText>{holiday.past ? HOLIDAY_WORDS.removeOver : HOLIDAY_WORDS.removeComing}</HrSheetText>
      {needsReason ? <HrReasonField hint={HOLIDAY_WORDS.reason} value={reason} onChange={setReason} error={problem.fields.reason} /> : null}
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
