import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrDateField, HrTextField, HrTimeField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import type { HrRequest } from '@/lib/hr/answer-request';
import { companyToday } from '@/lib/hr/clock';
import { formatDate, formatLength } from '@/lib/hr/dates';
import type { Shift } from '@/lib/hr/roster-types';
import { ASSIGN_WORDS, SHIFT_WORDS } from '@/lib/hr/roster-words';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { addShiftRequest, lengthWhileTyping, NAME_MISSING, newShiftProblems, newTimesProblems, newTimesRequest, NO_TIMES, renameShiftRequest, takeBackTimesRequest, timesFormOf, type NewShiftForm, type NewTimesForm, type TimesForm } from '@/lib/hr/shift-form';
import { currentOf, otherChangesText, timesText, type ComingVersion } from '@/lib/hr/shift-text';
import { WARNING_TEXT } from '@/lib/hr/shift-times';

/** The windows of the shifts: a new one, another name, new times from a day on, and taking those back. The website's roster/ShiftDialogs. */

/** The server takes no longer name. */
const MOST_LETTERS = 60;
type SheetProps = { sender: HrSender; onClose: () => void };

/** What every window here sends. `about`: the shift, so that nothing else is sent about it meanwhile. */
const sending = (sender: HrSender, about: string, request: HrRequest) => async () => {
  if (!(await sender.send([about], request))) return STILL_SENDING;
};

export function HrAddShiftSheet({ sender, onClose }: SheetProps) {
  const form = useHrForm<NewShiftForm>({ start: { name: '', ...NO_TIMES }, isTakenOnce: true });
  async function save() {
    if (!(await form.submit(newShiftProblems(form.values), sending(sender, 'new shift', addShiftRequest(form.values))))) return;
    showToast('Shift added');
    onClose();
  }
  return (
    <HrFormSheet title="Add shift" subtitle={SHIFT_WORDS.forEveryShop} form={form} label="Add shift" onSave={() => void save()} onClose={onClose}>
      <HrTextField label="Name" placeholder="Enter a name" maxLength={MOST_LETTERS} {...form.field('name')} />
      <TimesFields values={form.values} field={(name) => form.field(name)} />
    </HrFormSheet>
  );
}

export function HrRenameShiftSheet({ shift, sender, onClose }: SheetProps & { shift: Shift }) {
  const form = useHrForm({ start: { name: shift.name }, isTakenOnce: true });
  async function save() {
    const { name } = form.values;
    if (!(await form.submit(name.trim() ? {} : { name: NAME_MISSING }, sending(sender, shift.id, renameShiftRequest(shift, name))))) return;
    showToast('Shift saved');
    onClose();
  }
  return (
    <HrFormSheet title="Edit shift" subtitle={SHIFT_WORDS.editHours} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      <HrTextField label="Name" placeholder="Enter a name" maxLength={MOST_LETTERS} {...form.field('name')} />
    </HrFormSheet>
  );
}

export function HrShiftTimesSheet({ shift, sender, onClose }: SheetProps & { shift: Shift }) {
  const form = useHrForm<NewTimesForm>({ start: { ...timesFormOf(currentOf(shift)), validFrom: '' }, isTakenOnce: true });
  const { validFrom } = form.values;
  const others = otherChangesText(shift, validFrom);
  async function save() {
    if (!(await form.submit(newTimesProblems(form.values), sending(sender, shift.id, newTimesRequest(shift, form.values))))) return;
    showToast(`New times from ${formatDate(validFrom)}`);
    onClose();
  }
  return (
    <HrFormSheet title={`Change the times of ${shift.name}`} subtitle={`Now ${timesText(currentOf(shift))}`} form={form} label="Save the new times" onSave={() => void save()} onClose={onClose}>
      <HrDateField label="From which day" hint={SHIFT_WORDS.keepsBefore} min={companyToday()} {...form.field('validFrom')} />
      {others ? <HrSheetText tone="info">{others}</HrSheetText> : null}
      <TimesFields values={form.values} field={(name) => form.field(name)} />
    </HrFormSheet>
  );
}

export const HrTakeBackTimesSheet = ({ shift, version, sender, onClose }: SheetProps & { shift: Shift; version: ComingVersion }) => (
  <HrActionSheet
    title={ASSIGN_WORDS.takeBack}
    about={shift.name}
    follows={[`From ${formatDate(version.validFrom)} the shift was to be ${timesText(version)}. Without this change it keeps the times it has before that day.`]}
    label="Take back"
    danger
    done="Change taken back"
    busy={sender.isBusy(shift.id)}
    save={async () => (await sender.send([shift.id], takeBackTimesRequest(shift, version))) && { problem: null }}
    onClose={onClose}
  />
);

type Field = { value: string; onChange: (value: string) => void; error?: string };

/** Start, end, rest and grace, with the hours of work and the legal limits worked out while they are entered. */
function TimesFields({ values, field }: { values: TimesForm; field: (name: keyof TimesForm) => Field }) {
  const length = lengthWhileTyping(values);
  return (
    <>
      <HrTimeField label="Starts" start="09:00" {...field('starts')} />
      <HrTimeField label="Ends" start="18:00" hint={length?.overnight ? SHIFT_WORDS.nextDay : undefined} {...field('ends')} />
      <HrTimeField label="Rest from" start="13:00" {...field('restFrom')} />
      <HrTimeField label="Rest to" start="14:00" {...field('restTo')} />
      <HrTextField label="Grace" hint={SHIFT_WORDS.grace} keyboardType="number-pad" maxLength={3} {...field('graceMinutes')} />
      {length ? <HrSheetText tone="info">{[`${formatLength(length.workMinutes)} of work, without the rest.`, ...(length.overnight ? [`${SHIFT_WORDS.midnight.title}. ${SHIFT_WORDS.midnight.message}`] : [])].join('\n')}</HrSheetText> : null}
      {length && length.warnings.length > 0 ? <HrSheetText tone="warning">{[ASSIGN_WORDS.overLimits, ...length.warnings.map((warning) => WARNING_TEXT[warning])].join('\n')}</HrSheetText> : null}
    </>
  );
}
