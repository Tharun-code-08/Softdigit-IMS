import { useState } from 'react';
import { useConfirmExtra, type ExtraResults } from '@/hooks/use-hr-extra';
import { showActionSuccess } from '@/lib/action-feedback';
import { lengthText } from '../attendance/day-text';
import { NOT_DONE, ResultLines } from '../attendance/ResultLines';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button, Note } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea, TextField } from '../ui/fields';
import { foundText, partText, PAY_NOTE, WARNING } from './extra-text';
import type { ExtraLine } from './ExtraWindow';

/** Null for anything but whole minutes from 0 to what was found. */
function minutesIn(typed: string, found: number): number | null {
  const minutes = /^\d{1,5}$/.test(typed.trim()) ? Number(typed) : NaN;
  return minutes <= found ? minutes : null;
}

/** Extra time of one line, all of it or less with a reason, or many lines as they were found. */
export function ConfirmExtraDialog({ lines, onClose }: { lines: ExtraLine[]; onClose: () => void }) {
  const confirm = useConfirmExtra();
  const [first] = lines;
  const { found, part, confirmed } = first.extra;
  const [typed, setTyped] = useState(String(confirmed?.minutes ?? found));
  const [reason, setReason] = useState(confirmed?.reason ?? '');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [answered, setAnswered] = useState<ExtraResults | null>(null);
  const one = lines.length === 1;
  const minutes = minutesIn(typed, found);
  const isLess = one && minutes !== null && minutes < found;
  const busy = confirm.isPending;

  async function submit() {
    const written = reason.trim();
    const fields = {
      ...(one && minutes === null && { minutes: `Enter whole minutes from 0 to ${found}. If they worked longer, correct the times of the day.` }),
      ...(isLess && !written && { reason: 'Write why.' }),
    };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    const items = lines.map(({ employeeId, extra }) => ({
      employeeId, date: extra.date, part: extra.part, found: extra.found,
      minutes: one && minutes !== null ? minutes : extra.found, ...(isLess && { reason: written }),
    }));
    try {
      const answer = await confirm.mutateAsync({ items, undecided: lines.every(({ extra }) => !extra.confirmed) });
      const refused = answer.results.find((line) => !line.ok);
      if (one && refused) return setProblem({ fields: {}, window: refused.problem ?? NOT_DONE });
      if (refused) return setAnswered(answer);
      showActionSuccess({ message: one ? 'Extra time confirmed' : `Extra time confirmed: ${answer.done} lines` });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, [...(one ? ['minutes'] : []), ...(isLess ? ['reason'] : [])]));
    }
  }

  if (answered) {
    // The answers come in the order of the lines.
    const refused = answered.results.map((result, index) => ({ ...result, about: aboutOf(lines[index]) })).filter((line) => !line.ok);
    return (
      <Modal title={`Confirmed ${answered.done} of ${answered.results.length} lines`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        <Banner tone="warning" title={`Not confirmed: ${refused.length}`} message="The list says why." />
        <ResultLines label="What was not confirmed" lines={refused} />
      </Modal>
    );
  }

  return (
    <Modal
      title={one ? 'Confirm extra time?' : `Confirm ${lines.length} lines of extra time?`}
      subtitle={one ? aboutOf(first) : undefined}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={(
        <>
          <CancelButton busy={busy} onClick={onClose} />
          <Button type="submit" busy={busy && 'Confirming'}>{one ? 'Confirm' : `Confirm ${lines.length}`}</Button>
        </>
      )}
    >
      {one ? <Warnings line={first} /> : (
        <ul aria-label="The extra time" tabIndex={0} className="hr-sub max-h-60 shrink-0 overflow-y-auto">
          {lines.map((line) => (
            <li key={`${line.employeeId} ${line.extra.date} ${line.extra.part}`} className="flex flex-col gap-2 border-t border-hr-pressed py-3 first:border-t-0">
              <div><p className="font-semibold">{line.about}</p><p>{foundText(line.extra)}</p></div>
              <Warnings line={line} />
            </li>
          ))}
        </ul>
      )}
      <p className="hr-body">
        {one ? `The ${partText(part)} is ${lengthText(found)}.` : 'Each line is confirmed with all of its minutes. To confirm less, open one line by itself.'} When the times of the day change, it comes back to HR.
      </p>
      {one && (
        <TextField
          label="Minutes to confirm"
          inputMode="numeric"
          autoComplete="off"
          value={typed}
          onChange={setTyped}
          helper={minutes === null ? `From 0 to ${found}.` : `${lengthText(minutes)}. Found: ${found} minutes.`}
          error={problem.fields.minutes}
        />
      )}
      {isLess && (
        <>
          <Banner tone="warning" title="Time that was really worked has to be paid" message="Extra time has to be paid at double the wage. What you do not confirm counts as normal work." />
          <TextArea label="Reason" placeholder="Write a reason" helper="Required. It stands in the change history." maxLength={500} value={reason} onChange={setReason} error={problem.fields.reason} />
        </>
      )}
      <Note icon="info">{PAY_NOTE}</Note>
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

const aboutOf = ({ about, extra }: ExtraLine) => `${about}, ${partText(extra.part)}`;

const Warnings = ({ line: { extra } }: { line: ExtraLine }) => <>{extra.warnings.map((warning) => <Banner key={warning} tone="warning" title={WARNING[warning]} />)}</>;
