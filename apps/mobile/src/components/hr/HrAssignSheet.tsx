import { useState } from 'react';
import { HrCheckList } from '@/components/hr/HrCheckList';
import { HrChoiceField, HrDateField, HrReasonField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrPeopleField } from '@/components/hr/HrPeople';
import { HrText } from '@/components/hr/HrParts';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrReasonAsked } from '@/hooks/use-hr-reason';
import { useHrShifts } from '@/hooks/use-hr-roster';
import { getApiErrorMessage } from '@/lib/api-error';
import { assignHints, assignProblems, assignRequest, CHANGES, givesShift, WHAT, type AssignForm, type AssignStart } from '@/lib/hr/assign-form';
import { companyToday } from '@/lib/hr/clock';
import { formatDate } from '@/lib/hr/dates';
import { people as peopleText } from '@/lib/hr/payroll-format';
import { HINT_TEXT } from '@/lib/hr/roster-hints';
import { FROM_MONDAY, otherUsualText, WEEKDAYS } from '@/lib/hr/roster-text';
import type { DayChange, RosterRow, RosterSaved, Shift } from '@/lib/hr/roster-types';
import { ASSIGN_WORDS } from '@/lib/hr/roster-words';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { currentOf, timesText } from '@/lib/hr/shift-text';

const DAYS_OFF = FROM_MONDAY.map((day) => ({ value: String(day), text: WEEKDAYS[day] }));

/**
 * A usual shift from a day on, or another shift or a day off on some days, for one person or many. The website's
 * roster/AssignDialog. `rows`: what the page has loaded, which is what is known about the people who are chosen.
 */
export function HrAssignSheet({ start, rows, sender, onClose }: { start: AssignStart; rows: readonly RosterRow[]; sender: HrSender; onClose: () => void }) {
  const shifts = useHrShifts();
  // The same shift on the same days twice is the same as once.
  const form = useHrForm<AssignForm>({ start: start.form, isTakenOnce: true, names: { employeeIds: 'people' } });
  const { asked: isReasonAsked, watch } = useHrReasonAsked();
  const [saved, setSaved] = useState<RosterSaved | null>(null);

  const today = companyToday();
  const { what, people, weeklyOffs, change, from } = form.values;
  const isUsual = what === 'usual';
  const needsReason = isReasonAsked || (from !== '' && from < today);
  const inUse = (shifts.data ?? []).filter(({ archived }) => !archived);
  // A day of the past may have a shift that is archived by now. It cannot be given again.
  const shift = inUse.find(({ id }) => id === (form.values.shiftId || start.shiftFor[what]));
  const known = people.map((person) => rows.find(({ employeeId }) => employeeId === person.id));
  const others = isUsual && known.length === 1 && known[0] ? otherUsualText(known[0], from) : '';
  const hints = assignHints(form.values, { shift, shifts: shifts.data ?? [], known, today });
  /** With the values of all the others, so that no field that goes out of sight stays marked. */
  const choose = (next: Partial<AssignForm>) => form.set({ ...form.values, ...next });

  async function save() {
    const answer: { saved?: RosterSaved } = {};
    const done = await form.submit(assignProblems(form.values, { hasShift: shift !== undefined, needsReason }), watch(async () => {
      const sent = await sender.send<RosterSaved>(people.map(({ id }) => id), assignRequest(form.values, { shiftId: shift?.id ?? '', needsReason }));
      if (!sent) return STILL_SENDING;
      answer.saved = sent.data;
    }));
    if (!done || !answer.saved) return;
    if (answer.saved.left.length > 0) return setSaved(answer.saved);
    showToast(isUsual ? `Usual shift set from ${formatDate(from)}` : 'Roster changed');
    onClose();
  }

  if (saved) {
    return (
      <HrSheet title={saved.people > 0 ? `Saved for ${peopleText(saved.people)}` : ASSIGN_WORDS.nothingChanged} onClose={onClose} footer={<Button label="Done" size="sm" onPress={onClose} />}>
        <HrSheetText tone="warning">{`Left out: ${peopleText(saved.left.length)}. ${ASSIGN_WORDS.leftOut}`}</HrSheetText>
        <HrFacts lines={saved.left.map(({ name }) => name)} />
      </HrSheet>
    );
  }

  return (
    <HrFormSheet title={ASSIGN_WORDS.title} subtitle={start.about} form={form} label="Assign" onSave={() => void save()} onClose={onClose}>
      <HrChoiceField value={what} onChange={(next) => choose({ what: next })} choices={WHAT} />
      <HrPeopleField {...form.field('people')} />
      {isUsual ? null : <SelectField label="On these days" value={change} options={[...CHANGES]} onChange={(next) => choose({ change: next as DayChange })} error={form.problem.fields.change} />}
      {givesShift(form.values) ? (
        <>
          {shifts.isError && !shifts.data ? <StaleNotice message={getApiErrorMessage(shifts.error, 'Could not load the list of shifts.')} onRetry={() => void shifts.refetch()} /> : null}
          <SelectField label="Shift" placeholder={shifts.data || shifts.isError ? 'Choose a shift' : 'Loading…'} hint={shifts.data && inUse.length === 0 ? ASSIGN_WORDS.noShifts : undefined} value={shift?.id ?? ''} options={inUse.map(optionOf)} onChange={(shiftId) => form.set({ shiftId })} error={form.problem.fields.shiftId} />
        </>
      ) : null}
      <HrDateField label={isUsual ? 'From which day' : 'From'} hint={isUsual ? ASSIGN_WORDS.keepsBefore : undefined} {...form.field('from')} />
      {isUsual ? null : <HrDateField label="To" start={from || undefined} {...form.field('to')} />}
      {others ? <HrSheetText tone="info">{others}</HrSheetText> : null}
      {isUsual ? (
        <>
          <HrText tone="strong">{ASSIGN_WORDS.daysOff}</HrText>
          <HrCheckList label={ASSIGN_WORDS.daysOff} options={DAYS_OFF} value={weeklyOffs.map(String)} onChange={(chosen) => form.set({ weeklyOffs: chosen.map(Number).sort() })} error={form.problem.fields.weeklyOffs} />
        </>
      ) : null}
      {hints.length > 0 ? <HrSheetText tone="warning">{[ASSIGN_WORDS.overLimits, ...hints.map((hint) => HINT_TEXT[hint])].join('\n')}</HrSheetText> : null}
      {needsReason ? <HrReasonField hint={ASSIGN_WORDS.reason} {...form.field('reason')} /> : null}
    </HrFormSheet>
  );
}

const optionOf = (shift: Shift) => ({ value: shift.id, label: `${shift.name}, ${timesText(currentOf(shift))}` });
