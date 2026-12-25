import { useRef, useState } from 'react';
import { useAddLeaveDays, useSetOpening, type LeaveType, type PersonLeave } from '@/hooks/use-leave';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { addDays, addMonths } from '../data/dates';
import { changedMeanwhile } from '../job/job-text';
import { useOpenedRecord } from '../job/opened-record';
import { companyToday } from '../payroll/payroll-format';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { ChoiceCards, DateField, SelectField, TextArea, TextField } from '../ui/fields';
import { daysText, isDays, numberOf, openingText } from './leave-text';
import { useLeaveStart } from './LeaveSwitch';

/** The last day of the second month after a day: until then a day off that is owed is normally given. */
const lastDayToGive = (day: string) => addDays(`${addMonths(day.slice(0, 7), 3)}-01`, -1);

/** A line by hand. `types`: those to choose from. */
export function LeaveDaysDialog({ person: { employeeId, name }, types, onSaved, onClose }: { person: PersonLeave; types: LeaveType[]; onSaved: (saved: PersonLeave) => void; onClose: () => void }) {
  const add = useAddLeaveDays(employeeId);
  const sent = useRef<RequestKey | null>(null);
  const [form, setForm] = useState(() => ({ typeId: types.length === 1 ? types[0].id : '', way: 'ADD' as 'ADD' | 'TAKE', days: '', day: companyToday(), reason: '' }));
  const [chosenGiveBy, setGiveBy] = useState<string>();
  const [problem, setProblem] = useState(NO_PROBLEM);
  const set = (patch: Partial<typeof form>) => { setForm((now) => ({ ...now, ...patch })); setProblem(NO_PROBLEM); };
  const isOwed = form.way === 'ADD' && types.find(({ id }) => id === form.typeId)?.kind === 'DAY_OFF_OWED';
  const giveBy = chosenGiveBy ?? lastDayToGive(form.day);

  async function submit() {
    const { typeId, way, day, reason } = form;
    const days = numberOf(form.days);
    const fields = {
      ...(!typeId && { typeId: 'Choose a leave type from the list.' }),
      ...(!(days && isDays(days)) && { days: 'Type a number of days, such as 2 or 0.5.' }),
      ...(!reason.trim() && { reason: 'Write why.' }),
    };
    setProblem({ fields, window: '' });
    if (!days || Object.keys(fields).length > 0) return;
    const line = { typeId, days: way === 'ADD' ? days : -days, day, ...(isOwed && { giveBy }), reason: reason.trim() };
    sent.current = requestKeyFor(sent.current, line);
    try {
      const saved = await add.mutateAsync({ ...line, key: sent.current.key });
      showActionSuccess({ message: way === 'ADD' ? `${daysText(days)} added` : `${daysText(days)} taken away` });
      onSaved(saved);
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['typeId', 'days', 'day', 'reason', ...(isOwed ? ['giveBy'] : [])]));
    }
  }
  return (
    <Modal
      title="Add or take days"
      subtitle={name}
      busy={add.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={add.isPending} onClick={onClose} /><Button type="submit" busy={add.isPending && 'Saving'}>Save</Button></>}
    >
      <SelectField label="Leave type" placeholder="Choose one" value={form.typeId} onChange={(typeId) => set({ typeId })} options={types.map(({ id, name: label }) => ({ value: id, label }))} error={problem.fields.typeId} />
      <ChoiceCards legend="Add or take" hideLegend columns={2} value={form.way} onChange={(way) => set({ way })} choices={[{ value: 'ADD', title: 'Add days' }, { value: 'TAKE', title: 'Take days away' }]} />
      <TextField label="Days" inputMode="decimal" autoComplete="off" value={form.days} onChange={(days) => set({ days })} error={problem.fields.days} />
      <DateField label="Day" helper="From this day on they count, or are gone." value={form.day} onChange={(day) => set({ day })} error={problem.fields.day} />
      {isOwed && <DateField label="To be given by" helper="Normally the last day of the second month after it." value={giveBy} onChange={(day) => { setGiveBy(day); setProblem(NO_PROBLEM); }} error={problem.fields.giveBy} />}
      <TextArea label="Reason" helper="It stands beside the line and in the change history." maxLength={500} value={form.reason} onChange={(reason) => set({ reason })} error={problem.fields.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

/** A refusal about one number names its type, because the window has a field for each. */
const typeOf = (err: unknown) => (err as { response?: { data?: { error?: { details?: { typeId?: string } } } } }).response?.data?.error?.details?.typeId;

type OpeningProps = { person: PersonLeave; types: LeaveType[]; read: () => Promise<{ data?: PersonLeave; error?: unknown }>; onClose: () => void };

/** What somebody had when leave started here, typed in. Every number goes back with the one this window showed. */
export function OpeningDialog({ person: openedWith, types, read, onClose }: OpeningProps) {
  const { from, yearStart } = useLeaveStart();
  const save = useSetOpening(openedWith.employeeId);
  const { record, errors, show, clear, refused, banner } = useOpenedRecord(openedWith, [], read);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const rows = (record.opening?.days ?? []).map(({ typeId, days: was }) => ({ typeId, was, text: typed[typeId] ?? String(was ?? ''), name: types.find(({ id }) => id === typeId)?.name ?? '' }));

  async function submit() {
    // An empty field is nothing left.
    const days = rows.map(({ typeId, was, text }) => ({ typeId, was, days: text.trim() ? numberOf(text) : 0 }));
    const fields = Object.fromEntries(days.filter((one) => !isDays(one.days)).map(({ typeId }) => [typeId, 'Type a number from 0 to 365 with at most two decimals.']));
    show({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      await save.mutateAsync(days.map((one) => ({ ...one, days: one.days! })));
      showActionSuccess({ message: 'Opening balance saved' });
      onClose();
    } catch (err: unknown) {
      const typeId = typeOf(err);
      if (typeId && !changedMeanwhile(err)) show({ fields: { [typeId]: getApiErrorMessage(err, 'This number was not saved.') }, window: '' });
      else refused(err);
    }
  }
  return (
    <Modal
      title="Opening balance"
      subtitle={record.name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save</Button></>}
    >
      <p className="hr-sub text-hr-muted">{openingText(record.name, from, yearStart)} An empty field is 0.</p>
      {rows.map(({ typeId, name, was, text }) => (
        <TextField
          key={typeId}
          label={name}
          inputMode="decimal"
          autoComplete="off"
          helper={was === null ? 'Nothing entered yet.' : `Now ${daysText(was)}.`}
          value={text}
          onChange={(next) => { setTyped((now) => ({ ...now, [typeId]: next })); clear(); }}
          error={errors[typeId]}
        />
      ))}
      {banner}
    </Modal>
  );
}
