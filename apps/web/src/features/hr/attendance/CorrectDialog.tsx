import { useState, type ReactNode } from 'react';
import { useCorrectDays, type Change, type DayLeave, type DayRef, type LeaveHalves, type ResultLine, type Results } from '@/hooks/use-attendance';
import { showActionSuccess } from '@/lib/action-feedback';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button, Note } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { ChoiceCards, SelectField, TextArea, TextField } from '../ui/fields';
import { changeOf, correctProblems, fieldsOf, MOST_DAYS, RESULTS, startForm, type CorrectForm } from './correct-form';
import { leaveName, monthDayText } from './day-text';
import { NOT_DONE, ResultLines } from './ResultLines';

const KINDS = [
  { value: 'RESULT', title: 'Change the result', body: 'What the day counts as. The times stay as they are.' },
  { value: 'TIMES', title: 'Enter times', body: 'The same check-in, check-out or both for every chosen day.' },
] as const;

export const daysText = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;

type CorrectDialogProps = {
  title: string;
  about: string;
  days: DayRef[];
  /** Left out: chosen in the window. */
  kind?: Change['kind'];
  /** Of the one day, when it is known. A half on leave has no result to choose. */
  leave?: LeaveHalves | null;
  /** The fields for the person and the day, when they are not known yet. */
  who?: (error: string | undefined) => ReactNode;
  onClose: () => void;
  /** With the days that were saved. */
  onSaved?: (done: DayRef[]) => void;
};

/**
 * Times or a result by hand, for one day or many. The server first says what each day would be, and nothing is saved before
 * that was on screen. After a change of the form it is asked again.
 */
export function CorrectDialog({ title, about, days, kind, leave, who, onClose, onSaved }: CorrectDialogProps) {
  const correct = useCorrectDays();
  const [form, setForm] = useState(() => startForm(kind ?? 'RESULT'));
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [preview, setPreview] = useState<{ of: string; answer: Results } | null>(null);
  const [saved, setSaved] = useState<Results | null>(null);
  const set = (patch: Partial<CorrectForm>) => setForm((now) => ({ ...now, ...patch }));

  // A day is what it is with the times or the result, not with the reason.
  const asked = JSON.stringify([days, changeOf(form, leave)]);
  const shown = preview?.of === asked ? preview.answer.results : null;
  const possible = shown?.filter((line) => line.ok).length ?? 0;
  const one = days.length <= 1;

  async function submit() {
    const saving = possible > 0;
    const fields: Record<string, string> = { ...correctProblems(form, { saving, leave }), ...(days.length === 0 && { days: 'Choose a person.' }) };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    const input = { days, change: changeOf(form, leave) };
    try {
      if (!saving) return setPreview({ of: asked, answer: await correct.mutateAsync({ ...input, preview: true }) });
      const seen = days.map((day, index) => ({ ...day, seen: shown?.[index]?.seen }));
      const answer = await correct.mutateAsync({ ...input, days: seen, reason: form.reason.trim(), preview: false });
      const left = answer.results.filter((line) => !line.ok);
      if (left.length < answer.results.length) onSaved?.(answer.results.filter((line) => line.ok));
      if (one && left.length > 0) {
        // The day can be another one by now, so it has to be looked at again.
        setPreview(null);
        return setProblem({ fields: {}, window: left[0].problem ?? NOT_DONE });
      }
      if (left.length > 0) return setSaved(answer);
      showActionSuccess({ message: `${daysText(answer.done)} changed` });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, fieldsOf(form)));
    }
  }

  if (saved) {
    return (
      <Modal title={saved.done > 0 ? `Saved for ${saved.done} of ${daysText(saved.results.length)}` : 'Nothing was changed'} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        <Banner tone="warning" title={`Not changed: ${daysText(saved.results.length - saved.done)}`} />
        <ResultLines label="Days that were not changed" lines={saved.results.filter((line) => !line.ok)} />
      </Modal>
    );
  }

  const busy = correct.isPending;
  const tooMany = days.length > MOST_DAYS;
  const errors = problem.fields;
  return (
    <Modal
      wide={!one}
      title={title}
      subtitle={about}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <CancelButton busy={busy} onClick={onClose} />
          <Button type="submit" disabled={tooMany} busy={busy && (possible > 0 ? 'Saving' : 'Working it out')}>{possible === 0 ? 'See what changes' : one ? 'Save' : `Save for ${daysText(possible)}`}</Button>
        </>
      )}
    >
      {tooMany && <Banner tone="danger" title={`Choose at most ${MOST_DAYS} days at a time.`} />}
      {who?.(errors.days)}
      {!kind && <ChoiceCards legend="What to change" hideLegend value={form.kind} onChange={(next) => { set({ kind: next }); setProblem(NO_PROBLEM); }} choices={KINDS} />}
      {form.kind === 'TIMES' ? <TimesFields form={form} errors={errors} onChange={set} /> : <ResultFields form={form} leave={leave} errors={errors} onChange={set} />}
      <TextArea label="Reason" placeholder="Write a reason" helper="Required. The person can read it, and it stands in the change history." value={form.reason} onChange={(reason) => set({ reason })} error={errors.reason} />
      {shown && (one ? <OneDay line={shown[0]} /> : (
        <>
          <Banner tone={possible === shown.length ? 'info' : 'warning'} title={`This changes ${possible} of ${daysText(shown.length)}`} message={possible < shown.length && 'The other days stay as they are. The list says why.'} />
          <ResultLines label="What changes" lines={shown} />
        </>
      ))}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

type FieldsProps = { form: CorrectForm; errors: Record<string, string>; onChange: (patch: Partial<CorrectForm>) => void };

function TimesFields({ form, errors, onChange }: FieldsProps) {
  const time = (key: 'checkIn' | 'checkOut') => ({ value: form[key], onChange: (value: string) => onChange({ [key]: value }), error: errors[key], autoComplete: 'off' });
  return (
    <>
      <Note icon="info">Leave a time empty if it stays as it is. Breaks in the middle stay as the phone sent them, and are not worked time.</Note>
      <div className="grid grid-cols-2 gap-4">
        <TextField label="Check-in time" trailing="clock" placeholder="09:00" {...time('checkIn')} />
        <TextField label="Check-out time" trailing="clock" placeholder="18:00" helper="A time before the check-in is on the next day." {...time('checkOut')} />
      </div>
    </>
  );
}

function ResultFields({ form, leave, errors, onChange }: FieldsProps & Pick<CorrectDialogProps, 'leave'>) {
  const half = (key: 'first' | 'second') => ({ value: form[key], options: RESULTS, placeholder: 'Choose', error: errors[key] });
  return (
    <>
      <Note icon="info">The times stay as they are. The result does not settle a check-out time that is still open.</Note>
      <div className="grid grid-cols-2 gap-4">
        {/* Most days are the same all day, so the first choice fills in both. */}
        {leave?.first
          ? <OnLeave half="First half" leave={leave.first} />
          : <SelectField label="First half" {...half('first')} onChange={(value) => onChange({ first: value as CorrectForm['first'], ...(!form.second && { second: value as CorrectForm['second'] }) })} />}
        {leave?.second
          ? <OnLeave half="Second half" leave={leave.second} />
          : <SelectField label="Second half" {...half('second')} onChange={(value) => onChange({ second: value as CorrectForm['second'] })} />}
      </div>
    </>
  );
}

function OnLeave({ half, leave }: { half: string; leave: DayLeave }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="hr-foot-strong">{half}</p>
      <p className="hr-body break-words">{leaveName(leave)}</p>
    </div>
  );
}

function OneDay({ line }: { line: ResultLine | undefined }) {
  if (!line?.ok || !line.after) return <Banner tone="danger" title={line?.problem ?? NOT_DONE} />;
  return <Banner tone="info" title={`The day will be: ${monthDayText(line.after)}`} message={line.before && `Now: ${monthDayText(line.before)}`} />;
}
