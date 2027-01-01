import { useRef } from 'react';
import { HrChoiceField, HrDateField, HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import type { LeaveStart } from '@/components/hr/HrLeaveSwitch';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrFirstDay } from '@/hooks/use-hr-attendance';
import { useHrForm } from '@/hooks/use-hr-form';
import { describeError, refusalDetails } from '@/lib/errors';
import { companyToday } from '@/lib/hr/clock';
import { daysDone, daysLine, daysProblems, firstDayToAdd, giveByOf, isOwed, openingDays, openingField, openingFormOf, openingHint, openingProblems, type DaysForm, type OpeningForm } from '@/lib/hr/leave-balance';
import { addDaysRequest, setOpeningRequest } from '@/lib/hr/leave-requests';
import { openingText } from '@/lib/hr/leave-text';
import type { LeaveType, PersonLeave } from '@/lib/hr/leave-types';
import { saveEnd, STILL_SENDING } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

/** What HR enters by hand about the days somebody has. */
type Props = { person: PersonLeave; start: LeaveStart; sendAs: string; sender: HrSender; onClose: () => void };

const WAYS = [{ value: 'ADD', title: 'Add days' }, { value: 'TAKE', title: 'Take days away' }] as const;

/** One line by hand. `types`: those to choose from. `onSaved`: with the leave year the line is in. */
export function HrAddDaysSheet({ person, types, start, sendAs, sender, onSaved, onClose }: Props & { types: readonly LeaveType[]; onSaved: (year: number) => void }) {
  const today = companyToday();
  const firstDay = useHrFirstDay();
  const empty: DaysForm = { typeId: types.length === 1 ? types[0].id : '', way: 'ADD', days: '', day: today, giveBy: '', reason: '' };
  const form = useHrForm<DaysForm>({ start: empty, isTakenOnce: true });
  /** Only in memory: sending the same line twice adds it once. */
  const key = useRef<RequestKey | null>(null);
  const { values } = form;
  const withGiveBy = isOwed(values, person.balances);

  async function save() {
    const got: { person?: PersonLeave } = {};
    const done = await form.submit(daysProblems(values), async () => {
      const line = daysLine(values, withGiveBy);
      key.current = requestKeyFor(key.current, line, newSaveKey);
      const sent = await sender.send<PersonLeave>([sendAs], addDaysRequest(person.employeeId, line, key.current.key));
      if (!sent) return STILL_SENDING;
      got.person = sent.data;
    });
    if (!done) return;
    showToast(daysDone(values));
    onClose();
    if (got.person) onSaved(got.person.year.year);
  }

  return (
    <HrFormSheet title="Add or take days" subtitle={person.name} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      <SelectField label="Leave type" placeholder="Choose one" options={types.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('typeId')} />
      <HrChoiceField choices={WAYS} {...form.field('way')} />
      <HrTextField label="Days" keyboardType="decimal-pad" autoComplete="off" {...form.field('days')} />
      <HrDateField label="Day" hint="From this day on they count, or are gone." min={firstDayToAdd(firstDay, start.from)} max={today} {...form.field('day')} />
      {withGiveBy ? <HrDateField label="To be given by" hint="Normally the last day of the second month after it." min={values.day} {...form.field('giveBy')} value={giveByOf(values)} /> : null}
      <HrReasonField hint="It stands beside the line and in the change history." {...form.field('reason')} />
    </HrFormSheet>
  );
}

/** What somebody had when leave started here. Every number goes back with the one this window showed. `read`: the numbers of now, for "Reload". */
export function HrOpeningSheet({ person, types, start, read, sendAs, sender, onClose }: Props & { types: readonly LeaveType[]; read: () => Promise<PersonLeave> }) {
  const form = useHrForm<OpeningForm>({ start: openingFormOf(person), isTakenOnce: true, read: async () => openingFormOf(await read()) });
  const nameOf = (typeId: unknown) => types.find(({ id }) => id === typeId)?.name;

  async function save() {
    const done = await form.submit(openingProblems(form.values), async () => {
      try {
        const sent = await sender.send<PersonLeave>([sendAs], setOpeningRequest(person.employeeId, openingDays(form.values)));
        if (!sent) return STILL_SENDING;
      } catch (error) {
        // A refusal about one number names its type, as there is a field for each.
        const name = nameOf(refusalDetails(error).typeId);
        if (!name || saveEnd(error) !== 'REFUSED') throw error;
        return `${name}: ${describeError(error).message}`;
      }
    });
    if (!done) return;
    showToast('Opening balance saved');
    onClose();
  }

  return (
    <HrFormSheet title="Opening balance" subtitle={person.name} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{`${openingText(person.name, start.from, start.yearStart)} An empty field is 0.`}</HrSheetText>
      {form.values.rows.map(({ typeId, was }) => (
        <HrTextField key={typeId} label={nameOf(typeId) ?? 'Leave'} keyboardType="decimal-pad" autoComplete="off" hint={openingHint(was)} {...form.field(openingField(typeId))} />
      ))}
    </HrFormSheet>
  );
}
