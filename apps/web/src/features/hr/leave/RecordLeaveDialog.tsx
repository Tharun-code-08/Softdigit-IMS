import { useRef, useState } from 'react';
import type { EmployeeRef } from '@/hooks/use-employees';
import { useLeaveAvailable, useLeaveTypes } from '@/hooks/use-leave';
import { useRecordLeave, type LeavePart, type RecordedLine } from '@/hooks/use-leave-requests';
import { showActionSuccess } from '@/lib/action-feedback';
import { requestKeyFor } from '@/lib/request-key';
import { PeopleField } from '../employees/PeopleField';
import { unfinishedInputs } from '../employees/typed-inputs';
import { companyToday, people as peopleText } from '../payroll/payroll-format';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button, LoadProblem } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { SelectField, TextArea, TextField } from '../ui/fields';
import { countText, datesText, PARTS, REASON_HELP, rulesOn } from './leave-text';

/** The server's own limit for one save. */
const MOST_PEOPLE = 200;
const NOT_DONE = 'That was not possible. Try again.';
const FIELDS = ['employeeIds', 'typeId', 'from', 'to', 'part', 'reason'];

/** What the window opens with. */
export type LeaveStartForm = { people: EmployeeRef[]; from: string; part?: LeavePart };

/** What is wrong with the two days, by field. While a year is typed the browser already gives dates, such as in the year 2. */
export function dateProblems({ from, to }: { from: string; to: string }): Record<string, string> {
  const isWrong = (day: string) => !/^20\d\d-/.test(day);
  if (isWrong(from)) return { from: 'Choose a day.' };
  if (isWrong(to)) return { to: 'Choose a day.' };
  return to < from ? { to: 'The last day is before the first one.' } : {};
}

/**
 * Leave for one person or many. The server first says what it takes for each of them, and nothing is saved before that was on
 * screen. After a change of the form it is asked again.
 */
export function RecordLeaveDialog({ start, onClose }: { start: LeaveStartForm; onClose: () => void }) {
  const types = useLeaveTypes();
  const { from: leaveFrom, yearStart = 1 } = useLeaveAvailable(true).data ?? {};
  const record = useRecordLeave();
  // Made once: sending the same window again records nobody twice.
  const [{ key }] = useState(() => requestKeyFor(null, start));
  const [form, setForm] = useState({ people: start.people, typeId: '', from: start.from, to: start.from, part: start.part ?? 'WHOLE' as LeavePart, reason: '' });
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [preview, setPreview] = useState<{ of: string; lines: RecordedLine[] } | null>(null);
  const [saved, setSaved] = useState<RecordedLine[] | null>(null);
  const dates = useRef<HTMLDivElement>(null);
  const set = (patch: Partial<typeof form>) => setForm((now) => ({ ...now, ...patch }));

  const inUse = (types.data ?? []).filter(({ archived }) => !archived);
  const type = inUse.find(({ id }) => id === form.typeId);
  const mayBeHalf = form.from === form.to && !!type && rulesOn(type, form.from).halfDays;
  const part = mayBeHalf ? form.part : 'WHOLE';
  const input = { employeeIds: form.people.map(({ id }) => id), typeId: form.typeId, from: form.from, to: form.to, part };
  const asked = JSON.stringify(input);
  const shown = preview?.of === asked ? preview.lines : null;
  const possible = shown?.filter(({ ok }) => ok).length ?? 0;
  const tooMany = form.people.length > MOST_PEOPLE;
  const today = companyToday();
  const about = { typeName: type?.name ?? '', first: [form.from, today, leaveFrom ?? ''].sort().at(-1)!, yearStart };

  async function submit() {
    const fields: Record<string, string> = {
      ...(!input.employeeIds.length && { employeeIds: 'Choose a person.' }), ...(!type && { typeId: 'Choose a leave type.' }),
      ...dateProblems(form), ...unfinishedInputs(dates.current), ...(possible > 0 && !form.reason.trim() && { reason: 'Write why.' }),
    };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      if (possible === 0) return setPreview({ of: asked, lines: (await record.mutateAsync({ ...input, preview: true })).results });
      const { done, results } = await record.mutateAsync({ ...input, preview: false, key, reason: form.reason.trim() });
      if (done < results.length) return setSaved(results);
      showActionSuccess({ message: `Leave recorded for ${peopleText(done)}` });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, FIELDS));
    }
  }

  if (saved) {
    const left = saved.filter(({ ok }) => !ok);
    const done = saved.length - left.length;
    return (
      <Modal title={done ? `Recorded for ${done} of ${peopleText(saved.length)}` : 'Nothing was recorded'} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        <Banner tone="warning" title={`Not recorded for ${peopleText(left.length)}`} />
        <Lines label="People without this leave" lines={left} about={about} />
      </Modal>
    );
  }

  const busy = record.isPending;
  const errors = problem.fields;
  return (
    <Modal
      title="Record leave"
      subtitle="For leave that HR enters. It counts at once."
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <CancelButton busy={busy} onClick={onClose} />
          <Button type="submit" disabled={tooMany} busy={busy && (possible ? 'Recording' : 'Working it out')}>{possible === 0 ? 'See what it takes' : form.people.length === 1 ? 'Record leave' : `Record leave for ${peopleText(possible)}`}</Button>
        </>
      )}
    >
      {tooMany && <Banner tone="danger" title={`Choose at most ${MOST_PEOPLE} people at a time.`} />}
      <PeopleField people={form.people} onChange={(people) => set({ people })} error={errors.employeeIds} />
      {types.isLoadingError
        ? <LoadProblem what="list of leave types" error={types.error} onRetry={() => void types.refetch()} />
        : <SelectField label="Leave type" placeholder="Choose a leave type" value={form.typeId} onChange={(typeId) => set({ typeId })} options={inUse.map(({ id, name }) => ({ value: id, label: name }))} error={errors.typeId} />}
      <DatesFields form={{ ...form, part }} box={dates} mayBeHalf={mayBeHalf} errors={errors} onChange={set} />
      <TextArea label="Reason" placeholder="Write a reason" helper={REASON_HELP} maxLength={500} value={form.reason} onChange={(reason) => set({ reason })} error={errors.reason} />
      {shown && (
        <>
          <Banner tone={possible === shown.length ? 'info' : 'warning'} title={possible === shown.length ? 'This is what it takes' : `Possible for ${possible} of ${peopleText(shown.length)}`} message={datesText(input)} />
          <Lines label="What it takes" lines={shown} about={about} />
        </>
      )}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

type DatesForm = { from: string; to: string; part: LeavePart };
/** The days, and which part of a single one. A last day before the first one moves with it. */
export function DatesFields({ form: { from, to, part }, box, mayBeHalf, errors, onChange }: { form: DatesForm; box: React.RefObject<HTMLDivElement | null>; mayBeHalf: boolean; errors: Record<string, string>; onChange: (patch: Partial<DatesForm>) => void }) {
  return (
    <>
      <div ref={box} className="grid grid-cols-2 gap-4">
        <TextField label="First day" name="from" type="date" value={from} onChange={(day) => onChange({ from: day, ...((!to || to === from || to < day) && { to: day }) })} error={errors.from} />
        <TextField label="Last day" name="to" type="date" value={to} onChange={(day) => onChange({ to: day })} error={errors.to} />
      </div>
      {mayBeHalf && <SelectField label="Which part" value={part} onChange={(next) => onChange({ part: next as LeavePart })} options={PARTS} error={errors.part} />}
    </>
  );
}

type LinesProps = { label: string; lines: RecordedLine[]; about: Parameters<typeof countText>[1] };
/** What the server says about each person. A list that scrolls, so the keyboard has to reach it. */
function Lines({ label, lines, about }: LinesProps) {
  return (
    <ul aria-label={label} tabIndex={0} className="hr-sub max-h-60 shrink-0 overflow-y-auto">
      {lines.map(({ employeeId, name, ok, count, problem }) => (
        <li key={employeeId} className="border-t border-hr-pressed py-3 first:border-t-0">
          <p className="font-semibold">{name || 'One person'}</p>
          {ok && count ? <p>{countText(count, about)}</p> : <p className="text-hr-danger">{problem ?? NOT_DONE}</p>}
        </li>
      ))}
    </ul>
  );
}
