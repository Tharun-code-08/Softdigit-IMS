import { useRef, useState } from 'react';
import type { EmployeeRef } from '@/hooks/use-employees';
import { useLeaveAvailable, useLeaveTypes } from '@/hooks/use-leave';
import { useRecordLeave, type LeavePart, type RecordAs, type Recorded, type RecordedLine } from '@/hooks/use-leave-requests';
import { showActionSuccess } from '@/lib/action-feedback';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { PeopleField } from '../employees/PeopleField';
import { companyToday, people as peopleText } from '../payroll/payroll-format';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button, LoadProblem, TextLink } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { SelectField, TextArea } from '../ui/fields';
import { InView } from './InView';
import { countText, deciderText, REASON_HELP, RECORD_AS } from './leave-text';
import { mayBeHalf, PeriodFields, type Period } from './PeriodFields';

/** The server's own limit for one save. */
const MOST_PEOPLE = 200;
const NOT_DONE = 'That was not possible. Try again.';

type RecordLeaveProps = {
  /** Who and which day are filled in, when the window opens from a person or a day. */
  people?: EmployeeRef[];
  day?: string;
  part?: LeavePart;
  onClose: () => void;
};

/**
 * Leave for one person or many, which counts at once or goes to whoever decides about each of them. The server first says what it takes from each, and nothing is saved before that was on
 * screen. After a change of the form it is asked again.
 */
export function RecordLeaveDialog({ people: start = [], day, part = 'WHOLE', onClose }: RecordLeaveProps) {
  const record = useRecordLeave();
  const types = useLeaveTypes();
  const { from: leaveFrom = null, yearStart = 1 } = useLeaveAvailable(true).data ?? {};
  const sent = useRef<RequestKey | null>(null);
  const [people, setPeople] = useState(start);
  const [typeId, setTypeId] = useState('');
  const [period, setPeriod] = useState<Period>(() => {
    const today = companyToday();
    const first = day ?? (leaveFrom && leaveFrom > today ? leaveFrom : today);
    return { from: first, to: first, part };
  });
  const [as, setAs] = useState<RecordAs>('RECORDED');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [preview, setPreview] = useState<{ of: string; answer: Recorded } | null>(null);
  const [saved, setSaved] = useState<Recorded | null>(null);

  const offered = (types.data ?? []).filter(({ archived }) => !archived);
  const type = offered.find(({ id }) => id === typeId);
  const hasHalves = mayBeHalf(period, type);
  const asked = { employeeIds: people.map(({ id }) => id), typeId, ...period, part: hasHalves ? period.part : 'WHOLE' as const, as };
  const shown = preview?.of === JSON.stringify(asked) ? preview.answer.results : null;
  const possible = shown?.filter(({ ok }) => ok).length ?? 0;
  const one = people.length <= 1;
  const isSent = as === 'FILED';
  const text = ({ count, decides }: RecordedLine) => {
    if (!count) return null;
    const takes = countText(count, { type: type?.name ?? 'Left', from: period.from, yearStart });
    return isSent ? `${takes} ${decides ? `It goes to ${deciderText(decides)}.` : 'It counts at once.'}` : takes;
  };
  const verb = isSent ? { label: 'Send request', busy: 'Sending', done: 'Request sent', past: 'sent' } : { label: 'Record leave', busy: 'Recording', done: 'Leave recorded', past: 'recorded' };

  async function submit() {
    const saving = possible > 0;
    const fields = {
      ...((people.length === 0 || people.length > MOST_PEOPLE) && { employeeIds: `Choose 1 to ${MOST_PEOPLE} people.` }),
      ...(!typeId && { typeId: 'Choose a leave type from the list.' }),
      ...(saving && !reason.trim() && { reason: 'Write why.' }),
    };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      if (!saving) return setPreview({ of: JSON.stringify(asked), answer: await record.mutateAsync({ ...asked, preview: true }) });
      const leave = { ...asked, reason: reason.trim() };
      sent.current = requestKeyFor(sent.current, leave);
      const answer = await record.mutateAsync({ ...leave, key: sent.current.key, preview: false });
      // Answered: the next try is a new one, although it says the same.
      sent.current = null;
      const isAll = answer.results.every(({ ok }) => ok);
      // Of one person the window stays, with what stands in the way.
      if (!isAll && one) return setPreview({ of: JSON.stringify(asked), answer });
      if (!isAll) return setSaved(answer);
      showActionSuccess({ message: one ? verb.done : `${verb.done} for ${peopleText(answer.done)}` });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['employeeIds', 'typeId', 'from', 'to', 'reason', ...(hasHalves ? ['part'] : [])]));
    }
  }

  if (saved) {
    const left = saved.results.filter(({ ok }) => !ok);
    return (
      <Modal title={saved.done > 0 ? `${isSent ? 'Sent' : 'Recorded'} for ${saved.done} of ${peopleText(saved.results.length)}` : `Nothing was ${verb.past}`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        <Banner tone="warning" title={`Not ${verb.past}: ${peopleText(left.length)}`} />
        <Lines label="People without this leave" lines={left} textOf={text} onLeave={onClose} />
      </Modal>
    );
  }

  const busy = record.isPending;
  const errors = problem.fields;
  return (
    <Modal
      wide={!one}
      title="Record leave"
      subtitle="For one person or many"
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <CancelButton busy={busy} onClick={onClose} />
          <Button type="submit" busy={busy && (possible > 0 ? verb.busy : 'Working it out')}>{possible === 0 ? 'See what it takes' : one ? verb.label : `${verb.label} for ${peopleText(possible)}`}</Button>
        </>
      )}
    >
      {/* Also somebody who has left: their last days may still be leave. */}
      <PeopleField people={people} onChange={setPeople} state="all" error={errors.employeeIds} />
      {types.isLoadingError
        ? <LoadProblem what="list of leave types" error={types.error} onRetry={() => void types.refetch()} />
        : <SelectField label="Leave type" placeholder="Choose one" value={typeId} onChange={setTypeId} options={offered.map(({ id, name }) => ({ value: id, label: name }))} error={errors.typeId} />}
      <PeriodFields period={period} hasHalves={hasHalves} errors={errors} onChange={(patch) => setPeriod((now) => ({ ...now, ...patch }))} />
      <SelectField label="What happens with it" value={as} onChange={(next) => setAs(next as RecordAs)} options={RECORD_AS} />
      <TextArea label="Reason" helper={REASON_HELP} maxLength={500} value={reason} onChange={setReason} error={errors.reason} />
      {shown && (
        <InView>
          {one ? shown.map((line) => <OnePerson key={line.employeeId} line={line} text={text(line)} onLeave={onClose} />) : (
            <>
              <Banner tone={possible === shown.length ? 'info' : 'warning'} title={`Possible for ${possible} of ${peopleText(shown.length)}`} message={possible < shown.length && 'The others get no leave. The list says why.'} />
              <Lines label="What it takes" lines={shown} textOf={text} onLeave={onClose} />
            </>
          )}
        </InView>
      )}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

/** Leads to the leave or the permission that is there already. The page behind the window can be the one that opens it, so the window closes. */
function OtherLeave({ line: { details, problem }, onLeave }: { line: RecordedLine; onLeave: () => void }) {
  if (!details) return null;
  const { requestId, date } = details;
  // Only the sentence of the server says which of the two it is.
  return / permission on /.test(problem ?? '')
    ? <TextLink to={`/hr/leave/permission?month=${date.slice(0, 7)}&open=${requestId}`} onClick={onLeave}>Open that permission</TextLink>
    : <TextLink to={`/hr/leave/requests?open=${requestId}`} onClick={onLeave}>Open that leave</TextLink>;
}

function OnePerson({ line, text, onLeave }: { line: RecordedLine; text: string | null; onLeave: () => void }) {
  if (line.ok) return <Banner tone="info" title="What it takes" message={text} />;
  return <Banner tone="danger" title={line.problem ?? NOT_DONE} action={<OtherLeave line={line} onLeave={onLeave} />} />;
}

/** A list that scrolls, so the keyboard has to reach it. */
function Lines({ label, lines, textOf, onLeave }: { label: string; lines: RecordedLine[]; textOf: (line: RecordedLine) => string | null; onLeave: () => void }) {
  return (
    <ul aria-label={label} tabIndex={0} className="hr-sub max-h-60 shrink-0 overflow-y-auto">
      {lines.map((line) => (
        <li key={line.employeeId} className="border-t border-hr-pressed py-3 first:border-t-0">
          <p className="font-semibold">{line.name || 'Somebody who is no longer here'}</p>
          {line.ok ? <p>{textOf(line)}</p> : <p className="text-hr-danger">{line.problem ?? NOT_DONE}</p>}
          <OtherLeave line={line} onLeave={onLeave} />
        </li>
      ))}
    </ul>
  );
}
