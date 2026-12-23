import { useState } from 'react';
import { ConfirmDialog, FormErrorBanner } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { X } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  useAddPayslipLine,
  useApprovePayrollRun,
  useGeneratePayroll,
  useRemovePayslipLine,
  useReviewPayrollRun,
  type GenerateResult,
  type NotCalculated,
  type PayrollRun,
  type Payslip,
  type PayslipLine,
} from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDate } from '@/lib/format-money';
import { formatDate } from '../accounting/format-date';
import { LabelledField } from '../employees/LabelledField';
import { unfinishedInputs } from '../employees/typed-inputs';
import { NotCalculatedList, PayGapList } from './NotCalculatedList';
import { PayRunDialog } from './PayRunDialog';
import { ReturnRunDialog } from './ReturnRunDialog';
import { money, people, periodLabel, STATUS_LABEL } from './payroll-format';

/** The people named in a STAFF_NOT_CALCULATED refusal, when the server sent them. */
function notCalculatedOf(err: unknown): NotCalculated[] | null {
  const details = (err as { response?: { data?: { error?: { details?: unknown } } } }).response?.data?.error?.details;
  const list = Array.isArray(details) ? details : (details as { notCalculated?: unknown } | null | undefined)?.notCalculated;
  return Array.isArray(list) && list.length > 0 ? (list as NotCalculated[]) : null;
}

/** One run: its payslips, who is left out, and the steps from draft to paid. Only a draft can be changed. */
export function RunDetail({
  run,
  canManage,
  onReload,
  onClose,
}: {
  run: PayrollRun;
  /** Without it the run can only be read. */
  canManage: boolean;
  /** Reads the run again from the server; fails when it cannot be read. */
  onReload: () => Promise<PayrollRun>;
  onClose: () => void;
}) {
  const generate = useGeneratePayroll();
  const review = useReviewPayrollRun();
  const approve = useApprovePayrollRun();
  const removeLine = useRemovePayslipLine();
  const [built, setBuilt] = useState<GenerateResult | null>(null);
  const [notice, setNotice] = useState('');
  /** The people named in the open "Send for review" window, and whether the server had others; null while it is closed. */
  const [reviewing, setReviewing] = useState<{ people: NotCalculated[]; changed: boolean } | null>(null);
  /** The totals shown in the open "Approve" window. Kept as shown, so what is approved is what was read. */
  const [approving, setApproving] = useState<{ netTotal: string; employeeCount: number } | null>(null);
  const [checking, setChecking] = useState(false);
  const [returning, setReturning] = useState(false);
  const [paying, setPaying] = useState(false);
  const [addingTo, setAddingTo] = useState<Payslip | null>(null);
  const [removing, setRemoving] = useState<{ line: PayslipLine; employeeName: string } | null>(null);

  const isDraft = run.status === 'DRAFT';
  const editable = isDraft && canManage;
  const notCalculated = run.notCalculated ?? [];
  const payGaps = run.payGaps ?? [];
  const canReturn = canManage && (run.status === 'REVIEW' || run.status === 'APPROVED');

  // A window whose step is over is closed for good. Only hiding it would open it again, by itself and with old names
  // or totals, once the run is back at that step.
  if (reviewing && !editable) setReviewing(null);
  if (approving && run.status !== 'REVIEW') setApproving(null);
  if (returning && !canReturn) setReturning(false);
  if (paying && run.status !== 'APPROVED') setPaying(false);
  if (removing && !editable) setRemoving(null);
  if (addingTo && !editable) setAddingTo(null);

  async function onBuild() {
    setNotice('');
    setBuilt(null);
    try {
      setBuilt(await generate.mutateAsync(run.id));
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not build the payslips') });
    }
  }

  /** The list on screen may be old, and nobody may be left out without being named: read it again first. */
  async function openReview() {
    setNotice('');
    setChecking(true);
    try {
      const latest = await onReload();
      if (latest.status !== 'DRAFT') {
        setNotice(`Someone else has already moved this run. It is now: ${STATUS_LABEL[latest.status]}.`);
        return;
      }
      setReviewing({ people: latest.notCalculated ?? [], changed: false });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not check who is not calculated') });
    } finally {
      setChecking(false);
    }
  }

  async function onReview(named: NotCalculated[]) {
    setNotice('');
    try {
      await review.mutateAsync({ runId: run.id, confirmedEmployeeIds: named.map((person) => person.employeeId) });
      showActionSuccess({ message: 'Sent for review' });
      setBuilt(null);
      setReviewing(null);
    } catch (err: unknown) {
      if (getApiErrorCode(err) === 'STAFF_NOT_CALCULATED') {
        // Someone was left out after this window opened: show the names before asking again.
        const list = notCalculatedOf(err);
        setReviewing(list && { people: list, changed: true });
        if (!list) setNotice('Some people are not calculated. Check the list below, then send the run for review again.');
        return;
      }
      setReviewing(null);
      showActionError({ message: getApiErrorMessage(err, 'Could not send the run for review') });
    }
  }

  async function onApprove(expectedNetTotal: string) {
    setNotice('');
    try {
      await approve.mutateAsync({ runId: run.id, expectedNetTotal });
      showActionSuccess({ message: 'Run approved' });
    } catch (err: unknown) {
      if (getApiErrorCode(err) === 'RUN_TOTAL_CHANGED') {
        // The server says which of two things happened: the total moved on, or the payslips no longer add up to it.
        setNotice(`The run was not approved. ${getApiErrorMessage(err, 'Its total has changed.')} The newest numbers are shown below.`);
      } else {
        showActionError({ message: getApiErrorMessage(err, 'Could not approve the run') });
      }
    } finally {
      setApproving(null);
    }
  }

  async function onRemoveLine(line: PayslipLine) {
    try {
      await removeLine.mutateAsync(line.id);
      showActionSuccess({ message: 'Line removed' });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not remove the line') });
    } finally {
      setRemoving(null);
    }
  }

  return (
    <Card data-testid={`run-detail-${run.periodYear}-${run.periodMonth}`}>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 max-md:flex-col max-md:items-stretch max-md:gap-3">
        <CardTitle className="text-base">{periodLabel(run)} · {STATUS_LABEL[run.status]}</CardTitle>
        <div className="flex flex-wrap items-center gap-2 max-md:[&>button]:flex-1">
          {editable && (
            <>
              <Button size="sm" variant="outline" onClick={() => void onBuild()} loading={generate.isPending} loadingLabel="Building…">
                Build payslips
              </Button>
              <Button size="sm" onClick={() => void openReview()} disabled={generate.isPending} loading={checking} loadingLabel="Checking…">
                Send for review
              </Button>
            </>
          )}
          {canReturn && (
            <Button size="sm" variant="outline" onClick={() => { setNotice(''); setReturning(true); }}>Send back to draft</Button>
          )}
          {run.status === 'REVIEW' && canManage && (
            <Button
              size="sm"
              disabled={run.netTotal === undefined}
              onClick={() => setApproving({ netTotal: String(run.netTotal), employeeCount: run.employeeCount ?? 0 })}
            >
              Approve
            </Button>
          )}
          {run.status === 'APPROVED' && canManage && (
            <Button size="sm" disabled={run.netTotal === undefined} onClick={() => { setNotice(''); setPaying(true); }}>Pay the run</Button>
          )}
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <FormErrorBanner message={notice} />

        {run.outOfDate ? (
          <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200" data-testid="out-of-date">
            <p className="font-medium">
              {isDraft ? 'Staff or pay changed after these payslips were built.' : 'Staff or pay changed after this run was sent for review.'}
            </p>
            <p>
              {isDraft
                ? 'Build the payslips again before you send the run for review.'
                : 'The payslips below do not have these changes. To include them, send the run back to draft and build the payslips again.'}
            </p>
          </div>
        ) : null}

        {isDraft && run.returnReason ? (
          <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
            <p className="font-medium">Sent back to draft{run.returnedAt ? ` on ${formatRegionalDate(run.returnedAt)}` : ''}</p>
            <p className="mt-1 whitespace-pre-wrap break-words">{run.returnReason}</p>
          </div>
        ) : null}

        {run.status === 'PAID' && run.paymentReference ? (
          <p className="break-words text-sm">
            Paid{run.paymentDate ? ` on ${formatDate(run.paymentDate)}` : ''}. Bank reference: {run.paymentReference}
          </p>
        ) : null}

        {editable && built ? <BuildReport result={built} /> : null}

        {notCalculated.length > 0 ? (
          <section className="space-y-2 rounded-lg border border-border p-3" aria-label="Not calculated" data-testid="not-calculated">
            <h3 className="text-sm font-semibold">Not calculated: {people(notCalculated.length)}</h3>
            <p className="text-sm text-muted-foreground">They get no payslip in this run.</p>
            <NotCalculatedList items={notCalculated} linksFor={run} />
          </section>
        ) : null}

        {/* Worked out from today's pay, so it says nothing about payslips that are out of date. */}
        {payGaps.length > 0 && !run.outOfDate ? (
          <section className="space-y-2 rounded-lg border border-border p-3" aria-label="Days without pay" data-testid="pay-gaps">
            <h3 className="text-sm font-semibold">Days without pay: {people(payGaps.length)}</h3>
            <p className="text-sm text-muted-foreground">They get a payslip, but no earning is set for some of the days they were employed this month.</p>
            <PayGapList items={payGaps} linksFor={run} />
          </section>
        ) : null}

        {run.payslips?.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Deductions</TableHead>
                <TableHead className="text-right" data-mobile-cell="amount">Net</TableHead>
                <TableHead data-mobile-cell="wide">Lines</TableHead>
                {editable && <TableHead className="text-right">Adjust</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {run.payslips.map((ps) => (
                <TableRow key={ps.id}>
                  <TableCell className="text-sm">
                    <span className="font-medium">{ps.employee.name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">{ps.employee.employeeCode}</span>
                  </TableCell>
                  <TableCell className="text-right text-sm tabular-nums">{money(ps.gross)}</TableCell>
                  <TableCell className="text-right text-sm tabular-nums">{money(ps.deductions)}</TableCell>
                  <TableCell className="text-right text-sm font-medium tabular-nums">{money(ps.net)}</TableCell>
                  <TableCell className="min-w-56 text-xs text-muted-foreground">
                    <ul className="space-y-1">
                      {ps.lines.map((l) => (
                        <li key={l.id} className="flex flex-wrap items-center gap-1.5">
                          <span>{l.name} {l.type === 'DEDUCTION' ? '−' : ''}{money(l.amount)}</span>
                          {l.isManual ? <Badge variant="outline">Typed</Badge> : null}
                          {l.isManual && editable ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label={`Remove ${l.name} from ${ps.employee.name}`}
                              onClick={() => setRemoving({ line: l, employeeName: ps.employee.name })}
                            >
                              <X aria-hidden="true" />
                            </Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </TableCell>
                  {editable && (
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" aria-label={`Add a line for ${ps.employee.name}`} onClick={() => setAddingTo(ps)}>
                        + line
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">{editable ? 'No payslips yet. Build them from pay structures.' : 'No payslips yet.'}</p>
        )}

        {addingTo ? <AddLineForm key={addingTo.id} payslip={addingTo} onClose={() => setAddingTo(null)} /> : null}
      </CardContent>

      <ConfirmDialog
        open={reviewing !== null}
        onOpenChange={(open) => { if (!open) setReviewing(null); }}
        title={`Send the ${periodLabel(run)} run for review?`}
        description={(
          <div className="space-y-3">
            {reviewing?.changed ? <p role="alert" className="font-medium text-foreground">The list changed while this window was open. Check it again.</p> : null}
            {reviewing?.people.length ? (
              <>
                <p>{reviewing.people.length === 1 ? 'This person gets' : `These ${reviewing.people.length} people get`} no payslip in this run:</p>
                <NotCalculatedList items={reviewing.people} />
              </>
            ) : null}
            <p>The numbers cannot be changed while the run is in review.</p>
          </div>
        )}
        confirmLabel={reviewing?.people.length ? 'Send without them' : 'Send for review'}
        loading={review.isPending}
        onConfirm={() => { if (reviewing) void onReview(reviewing.people); }}
      />

      <ConfirmDialog
        open={approving !== null}
        onOpenChange={(open) => { if (!open) setApproving(null); }}
        title={`Approve the ${periodLabel(run)} run?`}
        description={approving ? (
          <dl className="grid grid-cols-2 gap-2">
            <dt>Staff</dt>
            <dd className="text-right font-medium tabular-nums text-foreground">{approving.employeeCount}</dd>
            <dt>Net total</dt>
            <dd className="text-right font-medium tabular-nums text-foreground">{money(approving.netTotal)}</dd>
          </dl>
        ) : undefined}
        confirmLabel="Approve"
        loading={approve.isPending}
        onConfirm={() => { if (approving) void onApprove(approving.netTotal); }}
      />

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => { if (!open) setRemoving(null); }}
        title={`Remove ${removing?.line.name ?? 'this line'}?`}
        description={removing ? `${removing.employeeName}: ${money(removing.line.amount)}` : undefined}
        confirmLabel="Remove line"
        variant="destructive"
        loading={removeLine.isPending}
        onConfirm={() => { if (removing) void onRemoveLine(removing.line); }}
      />

      {returning ? <ReturnRunDialog run={run} onClose={() => setReturning(false)} onRunMoved={setNotice} /> : null}
      {paying ? <PayRunDialog run={run} onClose={() => setPaying(false)} onRunMoved={setNotice} /> : null}
    </Card>
  );
}

/** What the last build did. The people not calculated are in the run's own list below it. */
function BuildReport({ result }: { result: GenerateResult }) {
  const removed = result.removed ?? [];
  const notCalculated = result.notCalculated ?? [];
  return (
    <div role="status" className="space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-sm" data-testid="build-report">
      <p className="font-medium">Payslips built for {people(result.created)}.</p>
      {removed.length > 0 ? (
        <>
          <p>Taken out of this run:</p>
          <ul className="list-disc space-y-1 pl-5">
            {removed.map((r) => (
              <li key={r.employeeId}>
                {r.name} ({r.employeeCode})
                {r.manualLines > 0 ? `, together with ${r.manualLines} typed ${r.manualLines === 1 ? 'line' : 'lines'}` : ''}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {notCalculated.length > 0 ? <p>{people(notCalculated.length)} not calculated. The names and reasons are below.</p> : null}
    </div>
  );
}

function AddLineForm({ payslip, onClose }: { payslip: Payslip; onClose: () => void }) {
  const addLine = useAddPayslipLine();
  const [type, setType] = useState<PayslipLine['type']>('EARNING');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [errors, setErrors] = useState<{ name?: string; amount?: string }>({});

  async function submit(form: HTMLFormElement) {
    const next: typeof errors = {};
    if (!name.trim()) next.name = 'Type a name for the line';
    if (!(Number(amount) > 0)) next.amount = 'Type an amount above 0';
    Object.assign(next, unfinishedInputs(form));
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    try {
      await addLine.mutateAsync({ payslipId: payslip.id, payload: { name: name.trim(), type, amount: Number(amount) } });
      showActionSuccess({ message: 'Line added' });
      onClose();
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not add the line') });
    }
  }

  return (
    <form className="space-y-3 border-t pt-3" noValidate aria-label={`Add a line for ${payslip.employee.name}`} onSubmit={(e) => { e.preventDefault(); void submit(e.currentTarget); }}>
      <h3 className="text-sm font-semibold">Add a line for {payslip.employee.name}</h3>
      <div className="flex flex-wrap items-start gap-3 max-md:grid max-md:grid-cols-2 max-md:[&>*]:min-w-0">
        <LabelledField label="Type">
          {(control) => (
            <Select value={type} onValueChange={(v) => setType(v as PayslipLine['type'])}>
              <SelectTrigger {...control} className="w-40 max-md:w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="EARNING">Earning</SelectItem>
                <SelectItem value="DEDUCTION">Deduction</SelectItem>
              </SelectContent>
            </Select>
          )}
        </LabelledField>
        <LabelledField label="Line name" error={errors.name}>
          {(control) => <Input {...control} className="w-52 max-md:w-full" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder={type === 'EARNING' ? 'Bonus' : 'Advance recovery'} />}
        </LabelledField>
        <LabelledField label="Amount" error={errors.amount}>
          {(control) => <Input {...control} className="w-32 max-md:w-full" name="amount" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />}
        </LabelledField>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" loading={addLine.isPending} loadingLabel="Adding…">Add line</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}
