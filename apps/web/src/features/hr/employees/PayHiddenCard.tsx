import { useState } from 'react';
import { usePayInBooks, useSetPayHidden, type Employee, type HidePayResult } from '@/hooks/use-employees';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { useAllPayrollRuns, usePayrollRuns, type ListedRun, type RunType } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { formatMonth } from '../data/dates';
import { inOneLine } from '../job/job-text';
import { companyToday, isOtherRun, monthOf, periodLabel, periodOf, runPath } from '../payroll/payroll-format';
import { Banner, Button, Card, CardTitle, TextLink } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextArea } from '../ui/fields';

/** For the Owner alone: who sees the pay of this person, with the way to hide it or show it again. */
export function PayHiddenCard({ employee }: { employee: Employee }) {
  const [asking, setAsking] = useState(false);
  const isHidden = employee.payHidden === true;
  // From the first month of the new payroll on the Owner has runs of their own for these people. A run can be there before its month.
  const firstMonth = usePaySetup().data?.firstMonth ?? null;
  const isComing = firstMonth !== null && firstMonth > companyToday().slice(0, 7);
  const runs = useAllPayrollRuns(isComing).data;
  const ownRunsFrom = !isComing || runs?.some((run) => run.method === 'FULL' && monthOf(run) === firstMonth) ? firstMonth : null;
  return (
    <Card>
      <CardTitle action={<Button size="small" look="secondary" onClick={() => setAsking(true)}>{isHidden ? 'Show it again' : 'Hide this pay'}</Button>}>Who sees this pay</CardTitle>
      <p className="hr-body px-4 pb-4">{isHidden ? `Only you. ${ownRunsFrom ? 'You pay this person with your own run.' : 'No payroll run pays this person: you pay them yourself, outside the website.'}` : 'You, HR, and everybody who sees salaries.'}</p>
      {asking && <PayHiddenDialog employeeId={employee.id} name={employee.name} wasHidden={isHidden} ownRunsFrom={ownRunsFrom} onClose={() => setAsking(false)} />}
    </Card>
  );
}

/** An older server names only the month. */
type Unfinished = { id?: string; month: string; type?: RunType };
const nameOf = ({ month, type }: Unfinished) => `${type === 'LEAVER' ? 'Leaver run of ' : type === 'EXTRA' ? 'Extra run of ' : ''}${periodLabel(periodOf(month))}`;

/** The runs that must be finished first, or null for any other refusal. */
function unfinishedRuns(err: unknown): Unfinished[] | null {
  if (getApiErrorCode(err) !== 'RUN_NOT_FINISHED') return null;
  const { runs, periods } = (err as { response?: { data?: { error?: { details?: { runs?: unknown; periods?: unknown } } } } }).response?.data?.error?.details ?? {};
  if (Array.isArray(runs) && runs.length > 0) return runs as Unfinished[];
  return Array.isArray(periods) && periods.length > 0 ? periods.map((month) => ({ month: String(month) })) : null;
}

/** A run of the new payroll holds nobody back once it is approved, one of the payroll of before only once it is paid. */
function whatToFinish(waiting: Unfinished[], runs: ListedRun[] | undefined): string {
  const them = waiting.length === 1 ? 'it' : 'them';
  // Leaver and extra runs are there only in the new payroll.
  const found = waiting.map((one) => (isOtherRun(one) ? { method: 'FULL' as const } : runs?.find((run) => monthOf(run) === one.month)));
  // Right for both, while nobody knows which one it is.
  if (found.includes(undefined)) return `Send ${them} back to draft.`;
  const [toApprove, toPay] = [true, false].map((isNew) => waiting.filter((_, at) => (found[at]?.method === 'FULL') === isNew));
  if (!toPay.length) return `Send ${them} back to draft, or approve ${them}.`;
  if (!toApprove.length) return `Send ${them} back to draft, or finish the payment.`;
  const named = (some: Unfinished[]) => inOneLine(some.map(nameOf));
  return `Send them back to draft. Or approve ${named(toApprove)}, and finish the payment of ${named(toPay)}.`;
}

function PayHiddenDialog({ employeeId, name, wasHidden, ownRunsFrom, onClose }: { employeeId: string; name: string; wasHidden: boolean; /** The month from which on the Owner has runs of their own. Null: not yet. */ ownRunsFrom: string | null; onClose: () => void }) {
  const save = useSetPayHidden(employeeId);
  // As it was when the window opened: the record is read again before the window closes.
  const [hide] = useState(!wasHidden);
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState('');
  const [unfinished, setUnfinished] = useState<Unfinished[]>([]);
  const [result, setResult] = useState<HidePayResult | null>(null);
  const runs = usePayrollRuns(unfinished.length > 0).data;
  const isBooked = usePayInBooks(employeeId, hide).data;

  async function submit() {
    setFailure('');
    setUnfinished([]);
    try {
      const saved = await save.mutateAsync({ hidden: hide, reason: reason.trim() || undefined });
      showActionSuccess({ message: hide ? 'Pay hidden' : 'Pay shown again' });
      if (saved.removedFromDrafts.length > 0 || saved.invitationCancelled) setResult(saved);
      else onClose();
    } catch (err: unknown) {
      const waiting = unfinishedRuns(err);
      if (waiting) setUnfinished(waiting);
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
              {ownRunsFrom
                ? <Banner tone="info" title="They go into your own run, with what was typed for them" message={`They are taken out of every draft of HR. What was typed for a month before ${formatMonth(ownRunsFrom)} is lost.`} />
                : <Banner tone="info" title="No payroll run pays them any more" message="They are taken out of every draft, with the lines typed for them. You pay them yourself, outside the website." />}
              {isBooked && <p className="hr-body">The books keep the entries of the runs that paid {name}. Whoever can open them can still work this pay out.</p>}
            </>
          ) : (
            <p className="hr-body">
              {ownRunsFrom
                ? 'Everybody who sees salaries sees the pay again, also the amounts of before. Your own runs stay yours.'
                : 'Everybody who sees salaries sees it again, also what was paid before. The person is in the payroll again when payslips are built.'}
            </p>
          )}
          <TextArea label="Reason (you can leave it out)" maxLength={500} helper={hide ? 'Others can read it in the history once the pay is shown again.' : 'Others can read it in the history.'} value={reason} onChange={setReason} />
          {unfinished.length > 0 && (
            <Banner
              tone="danger"
              title={`${name} is in ${unfinished.length === 1 ? 'a run that is' : 'runs that are'} not finished`}
              message={(
                <>
                  {unfinished.map((run) => <TextLink key={run.id ?? run.month} to={runPath({ ...periodOf(run.month), id: run.id, type: run.type })} className="mr-3">{nameOf(run)}</TextLink>)}
                  <span className="block">{whatToFinish(unfinished, runs)} Then hide the pay.</span>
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
