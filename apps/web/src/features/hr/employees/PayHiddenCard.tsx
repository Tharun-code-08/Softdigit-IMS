import { useState } from 'react';
import { useSetPayHidden, type Employee, type HidePayResult } from '@/hooks/use-employees';
import { usePayrollRuns } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { monthOf, periodLabel, periodOf, runPath } from '../payroll/payroll-format';
import { Banner, Button, Card, CardTitle, TextLink } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea } from '../ui/fields';

/** For the Owner alone: who sees the pay of this person, with the way to hide it or show it again. */
export function PayHiddenCard({ employee }: { employee: Employee }) {
  const [asking, setAsking] = useState(false);
  const isHidden = employee.payHidden === true;
  return (
    <Card>
      <CardTitle action={<Button size="small" look="secondary" onClick={() => setAsking(true)}>{isHidden ? 'Show it again' : 'Hide this pay'}</Button>}>Who sees this pay</CardTitle>
      <p className="hr-body px-4 pb-4">{isHidden ? 'Only you. No payroll run pays this person: you pay them yourself, outside the website.' : 'You, HR, and everybody who sees salaries.'}</p>
      {asking && <PayHiddenDialog employeeId={employee.id} name={employee.name} wasHidden={isHidden} onClose={() => setAsking(false)} />}
    </Card>
  );
}

/** The months of the runs that must be finished first, or null for any other refusal. */
function unfinishedRuns(err: unknown): string[] | null {
  if (getApiErrorCode(err) !== 'RUN_NOT_FINISHED') return null;
  const periods = (err as { response?: { data?: { error?: { details?: { periods?: unknown } } } } }).response?.data?.error?.details?.periods;
  return Array.isArray(periods) && periods.length > 0 ? periods.map(String) : null;
}

function PayHiddenDialog({ employeeId, name, wasHidden, onClose }: { employeeId: string; name: string; wasHidden: boolean; onClose: () => void }) {
  const save = useSetPayHidden(employeeId);
  // As it was when the window opened: the record is read again before the window closes.
  const [hide] = useState(!wasHidden);
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState('');
  const [unfinished, setUnfinished] = useState<string[]>([]);
  const [result, setResult] = useState<HidePayResult | null>(null);
  const runs = usePayrollRuns(unfinished.length > 0).data;
  // A run of the new payroll holds nobody back once it is approved.
  const isNew = unfinished.every((month) => runs?.some((run) => run.method === 'FULL' && monthOf(run) === month));

  async function submit() {
    setFailure('');
    setUnfinished([]);
    try {
      const saved = await save.mutateAsync({ hidden: hide, reason: reason.trim() || undefined });
      showActionSuccess({ message: hide ? 'Pay hidden' : 'Pay shown again' });
      if (saved.removedFromDrafts.length > 0 || saved.invitationCancelled) setResult(saved);
      else onClose();
    } catch (err: unknown) {
      const months = unfinishedRuns(err);
      if (months) setUnfinished(months);
      else setFailure(getApiErrorMessage(err, hide ? 'Could not hide the pay' : 'Could not show the pay'));
    }
  }

  // One window for the question and the result, so that it gives the keyboard back to the button that opened it.
  return (
    <Modal
      title={result ? `The pay of ${name} is hidden` : hide ? `Hide the pay of ${name}?` : `Show the pay of ${name} again?`}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={result ? undefined : () => void submit()}
      footer={result
        ? <Button onClick={onClose}>Done</Button>
        : <><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>{hide ? 'Hide the pay' : 'Show the pay'}</Button></>}
    >
      {result ? <HiddenResult result={result} /> : (
        <>
          {hide ? (
            <>
              <p className="hr-body">Then only you see their pay, bank details and ID numbers, and only you change their mobile number and login.</p>
              <Banner tone="info" title="No payroll run pays them any more" message="They are taken out of every draft, with the lines typed for them. You pay them yourself, outside the website." />
            </>
          ) : <p className="hr-body">Everybody who sees salaries sees it again, also what was paid before. The person is in the payroll again when payslips are built.</p>}
          <TextArea label="Reason (you can leave it out)" maxLength={500} helper={hide ? 'Others can read it in the history once the pay is shown again.' : 'Others can read it in the history.'} value={reason} onChange={setReason} />
          {unfinished.length > 0 && (
            <Banner
              tone="danger"
              title={`${name} is in ${unfinished.length === 1 ? 'a run that is' : 'runs that are'} not finished`}
              message={(
                <>
                  {unfinished.map((month) => <TextLink key={month} to={runPath(periodOf(month))} className="mr-3">{periodLabel(periodOf(month))}</TextLink>)}
                  <span className="block">Send {unfinished.length === 1 ? 'it' : 'them'} back to draft, or {isNew ? `approve ${unfinished.length === 1 ? 'it' : 'them'}` : 'finish the payment'}. Then hide the pay.</span>
                </>
              )}
            />
          )}
          {failure && <Banner tone="danger" title={failure} />}
        </>
      )}
    </Modal>
  );
}

/** What was taken away with it. */
function HiddenResult({ result: { removedFromDrafts, invitationCancelled } }: { result: HidePayResult }) {
  return (
    <>
      {removedFromDrafts.length > 0 && (
        <div className="hr-body">
          <p>Taken out of these drafts:</p>
          <ul>
            {removedFromDrafts.map(({ runId, period, manualLines }) => (
              <li key={runId}>{periodLabel(periodOf(period))}{manualLines > 0 && `, together with ${manualLines} typed ${manualLines === 1 ? 'line' : 'lines'}`}</li>
            ))}
          </ul>
        </div>
      )}
      {invitationCancelled && <Banner tone="info" title="The open invitation to the phone app was cancelled" message="You can invite this person again yourself." />}
    </>
  );
}
