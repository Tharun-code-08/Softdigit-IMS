import { useState } from 'react';
import { useConfirmEnds, useDecidePunches, type ResultLine, type Results } from '@/hooks/use-attendance';
import { useDecideRequests, type Approval } from '@/hooks/use-hr-approvals';
import { useDecideLeave } from '@/hooks/use-leave-requests';
import { showActionSuccess } from '@/lib/action-feedback';
import { monthDayText, punchName } from '../attendance/day-text';
import { NOT_DONE, ResultLines } from '../attendance/ResultLines';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea } from '../ui/fields';
import { detailsOf, lineName, punchOf } from './approval-text';

/** What HR can decide for many lines at once, always one kind at a time. */
export type AnswerKind = 'CORRECTION' | 'LEAVE' | 'PERMISSION' | 'CHECK_IN' | 'CHECK_OUT';
/** The server takes no more in one go. */
export const MOST_LINES = 200;

type Verb = { label: string; busy: string; done: string };
const REJECT: Verb = { label: 'Reject', busy: 'Rejecting', done: 'rejected' };
export const YES: Record<AnswerKind, Verb> = {
  CORRECTION: { label: 'Approve', busy: 'Approving', done: 'approved' },
  LEAVE: { label: 'Approve', busy: 'Approving', done: 'approved' },
  PERMISSION: { label: 'Approve', busy: 'Approving', done: 'approved' },
  CHECK_IN: { label: 'Accept', busy: 'Accepting', done: 'accepted' },
  CHECK_OUT: { label: 'Confirm', busy: 'Confirming', done: 'confirmed' },
};

/** "request", "check-ins". The kind CHECK_IN also has check-outs that HR has to look at. */
function thing(kind: AnswerKind, lines: Approval[], count = lines.length): string {
  const end = count === 1 ? '' : 's';
  if (kind === 'CORRECTION' || kind === 'LEAVE' || kind === 'PERMISSION') return `request${end}`;
  if (kind === 'CHECK_OUT') return `check-out${end}`;
  const names = new Set(lines.map((line) => { const punch = punchOf(line); return punch ? punchName(punch) : 'check-in'; }));
  return names.size === 1 ? `${[...names][0]}${end}` : 'check-ins and check-outs';
}

function whatFollows(kind: AnswerKind, yes: boolean, one: boolean): string {
  if (kind === 'CORRECTION') {
    if (!yes) return one ? 'Then the day stays as it is.' : 'Then the days stay as they are.';
    return `Then the times they ask for count, and ${one ? 'the day is' : 'the days are'} worked out again with them.`;
  }
  if (kind === 'LEAVE') return yes ? 'Then the days count as leave, in Attendance and in the balances.' : 'Then the days stay as they are, and nothing is taken from the balances.';
  if (kind === 'PERMISSION') return yes ? 'Then the time they are away counts as permission, as far as they were really away.' : 'Then time away counts as late, early or missed.';
  if (kind === 'CHECK_OUT') return `Then the automatic time counts as the end of the work${one ? '' : ' of each day'}.`;
  if (yes) return one ? 'Then it counts, and the day is worked out again with it.' : 'Then they count, and the days are worked out again with them.';
  return one ? 'Then it no longer counts, and the day is worked out again without it. It stays on record.' : 'Then they no longer count, and the days are worked out again without them. They stay on record.';
}

/** A result by hand takes the pay, whatever the times are. */
const hasHandResult = (kind: AnswerKind, yes: boolean, lines: Approval[]) =>
  (kind === 'CHECK_IN' || (kind === 'CORRECTION' && yes)) && lines.some(({ day }) => day?.corrected?.result);

type AnswerDialogProps = { kind: AnswerKind; yes: boolean; lines: Approval[]; onClose: () => void };

/**
 * Yes or no to one line or to many, with a reason where one is needed. One request for leave has a window of its own, which says
 * more about it: LeaveAnswerDialog. What was refused, and what still waits for HR after the
 * times a person asked for, stays on screen.
 */
export function AnswerDialog({ kind, yes, lines, onClose }: AnswerDialogProps) {
  const requests = useDecideRequests();
  const leave = useDecideLeave();
  const punches = useDecidePunches();
  const ends = useConfirmEnds();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [answered, setAnswered] = useState<Results | null>(null);
  const busy = requests.isPending || leave.isPending || punches.isPending || ends.isPending;
  const verb = yes ? YES[kind] : REJECT;
  const one = lines.length === 1;
  // The server asks for one when somebody was refused at the phone at first.
  const isNeeded = !yes || (kind === 'CHECK_IN' && lines.some((line) => punchOf(line)?.state === 'REFUSED'));
  const hasField = isNeeded || kind === 'CORRECTION' || kind === 'LEAVE' || kind === 'PERMISSION';
  const tellsDay = kind === 'CORRECTION' && yes;

  async function send(written: string | undefined): Promise<Results> {
    const decision = yes ? 'APPROVED' : 'REJECTED';
    if (kind === 'CORRECTION') return requests.mutateAsync({ ids: lines.map(({ id }) => id), decision, comment: written });
    if (kind === 'LEAVE' || kind === 'PERMISSION') {
      const { done, results } = await leave.mutateAsync({ requests: lines.map((line) => ({ id: line.id, ...(yes && { seen: seenOf(line) }) })), decision, comment: written });
      // In the order of the lines.
      return { done, results: results.map(({ name, ok, problem: why }, index) => ({ employeeId: lines[index].employeeId, date: lines[index].date ?? '', name, ok, problem: why, before: null, after: null })) };
    }
    if (kind === 'CHECK_IN') return punches.mutateAsync({ ids: lines.flatMap(({ punchId }) => punchId ?? []), verdict: yes ? 'ACCEPTED' : 'REJECTED', undecided: true, reason: written });
    return ends.mutateAsync({ days: lines.flatMap(({ employeeId, date, day }) => (date && day?.closedAt ? [{ employeeId, date, time: day.closedAt }] : [])) });
  }

  async function submit() {
    const written = reason.trim();
    setProblem(isNeeded && !written ? { fields: { reason: 'Write why.' }, window: '' } : NO_PROBLEM);
    if (isNeeded && !written) return;
    try {
      const answer = await send(written || undefined);
      const refused = answer.results.find((line) => !line.ok);
      if (one && refused) return setProblem({ fields: {}, window: refused.problem ?? NOT_DONE });
      if (refused || (tellsDay && answer.results.some(isOpen))) return setAnswered(answer);
      const after = tellsDay && one ? answer.results[0]?.after : null;
      showActionSuccess({ message: one ? [`The ${thing(kind, lines)} is ${verb.done}`, after && monthDayText(after)].filter(Boolean).join('. ') : `${answer.done} ${thing(kind, lines, answer.done)} ${verb.done}` });
      onClose();
    } catch (err: unknown) {
      const { fields, window } = saveProblem(err, hasField ? ['reason', 'comment'] : []);
      setProblem({ fields: { reason: fields.reason ?? fields.comment ?? '' }, window });
    }
  }

  if (answered) {
    const { done } = answered;
    // The answers come in the order of the lines.
    const results = answered.results.map((result, index) => ({ ...result, about: lines[index]?.employeeId === result.employeeId ? lineName(lines[index]) : undefined }));
    const refused = results.filter((line) => !line.ok);
    const open = tellsDay ? results.filter(isOpen) : [];
    const count = refused.length > 0 ? `${done} of ${results.length}` : done;
    return (
      <Modal title={one ? `The ${thing(kind, lines)} is ${verb.done}` : `${count} ${thing(kind, lines, results.length)} ${verb.done}`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        {refused.length > 0 && (
          <>
            <Banner tone="warning" title={`Not ${verb.done}: ${refused.length}`} message="The list says why." />
            <ResultLines label={`What was not ${verb.done}`} lines={refused} />
          </>
        )}
        {open.length > 0 && (
          <>
            <Banner tone="warning" title={open.length === 1 ? 'The day still waits for HR' : `Days that still wait for HR: ${open.length}`} message="The times are entered, but they do not settle the day. The day itself says why." />
            <ResultLines isDone label="Days that still wait for HR" lines={open} />
          </>
        )}
      </Modal>
    );
  }

  return (
    <Modal
      title={`${verb.label} ${one ? 'this' : lines.length} ${thing(kind, lines)}?`}
      subtitle={one ? lineName(lines[0]) : undefined}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <CancelButton busy={busy} onClick={onClose} />
          <Button type="submit" look={yes ? 'primary' : 'danger'} busy={busy && verb.busy}>{verb.label}{one ? '' : ` ${lines.length}`}</Button>
        </>
      )}
    >
      {one ? <Details line={lines[0]} /> : (
        <ul aria-label={`The ${thing(kind, lines)}`} tabIndex={0} className="hr-sub max-h-60 shrink-0 overflow-y-auto">
          {lines.map((line) => (
            <li key={line.id} className="border-t border-hr-pressed py-3 first:border-t-0"><p className="font-semibold">{lineName(line)}</p><Details line={line} /></li>
          ))}
        </ul>
      )}
      <p className="hr-body">{whatFollows(kind, yes, one)}</p>
      {hasHandResult(kind, yes, lines) && <Banner tone="warning" title={one ? 'HR has set the result of this day' : 'HR has set the result of some of these days'} message="That result stays until somebody undoes it, whatever the times are." />}
      {hasField && (
        <TextArea
          label={isNeeded ? 'Reason' : 'Answer'}
          placeholder={isNeeded ? 'Write a reason' : undefined}
          helper={!isNeeded ? 'Not required. The person can read it.' : yes ? 'Required. It stands in the change history.' : 'Required. The person can read it.'}
          maxLength={500}
          value={reason}
          onChange={setReason}
          error={problem.fields.reason}
        />
      )}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

/** What the page showed that leave or permission takes. */
function seenOf({ leave, permission }: Approval) {
  if (leave) return { days: leave.days, unpaidDays: leave.unpaidDays };
  return permission ? { minutes: permission.minutes, unpaidMinutes: permission.unpaidMinutes } : undefined;
}

const isOpen = ({ ok, after }: ResultLine) => ok && Boolean(after?.waiting);

const Details = ({ line }: { line: Approval }) => <div className="hr-sub wrap-anywhere">{detailsOf(line).map((text) => <p key={text}>{text}</p>)}</div>;
