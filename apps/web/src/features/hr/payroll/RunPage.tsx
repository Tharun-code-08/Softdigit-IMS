import { useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import {
  useApprovePayrollRun,
  useExportRun,
  useGeneratePayroll,
  usePayrollRun,
  usePayrollRuns,
  useRemovePayslipLine,
  useReviewPayrollRun,
  type GenerateResult,
  type NotCalculated,
  type PayrollRun,
  type Payslip,
  type PayslipLine,
  type RunAction,
} from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { downloadCsv } from '@/lib/csv';
import { checkExportAllowed } from '@/lib/export-gate';
import { formatRegionalDate } from '@/lib/format-money';
import { hasPermission } from '@/lib/permissions';
import { formatDate } from '@/pages/accounting/format-date';
import { useAuthStore } from '@/store/authStore';
import { useIsOwnRecord, useOwnRecord } from '../door/use-hr-can';
import { Badge, Banner, Button, ButtonLink, Card, DetailList, DetailRow, EmptyState, LoadProblem, Note, Tile } from '../ui/basics';
import { Stepper } from '../ui/charts';
import { Confirm, Modal } from '../ui/dialogs';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { AddLineDialog } from './AddLineDialog';
import { MonthRun } from './month/MonthRun';
import { NotCalculatedList, PayGapList } from './NotCalculatedList';
import { OwnerOnlyNote } from './OwnerOnlyNote';
import { PayRunDialog } from './PayRunDialog';
import { ReturnRunDialog } from './ReturnRunDialog';
import { monthInAddress, monthOf, people, periodLabel, rupees, STATUS_LABEL } from './payroll-format';
import { useOutOfDate } from './run/out-of-date';
import { RUN_STATUS } from './RunsPage';

/** What a run offers at each step when the server does not say it. */
const ACTIONS: Record<PayrollRun['status'], RunAction[]> = { DRAFT: ['generate', 'review'], REVIEW: ['approve', 'return'], APPROVED: ['return', 'pay'], PAID: [] };

const STEP = { DRAFT: 2, REVIEW: 3, APPROVED: 5, PAID: 5 } as const;

/** The run of the month in the address, which is the one of HR for the Owner too, or the run with the id in the address. */
export function RunPage() {
  const { month = '' } = useParams();
  return monthInAddress(month) ? <RunOfMonth month={month} /> : <LoadedRun key={month} id={month} />;
}

/** The server knows runs by id, so the month is looked up in the list first. */
function RunOfMonth({ month }: { month: string }) {
  const runs = usePayrollRuns();
  return (
    <Loaded query={runs}>
      {(all) => {
        const run = all.find((item) => monthOf(item) === month);
        return run
          ? <LoadedRun key={run.id} id={run.id} />
          : <EmptyState icon="file" title="There is no run for this month" body="Start it from the list of runs." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />;
      }}
    </Loaded>
  );
}

function LoadedRun({ id }: { id: string }) {
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const run = usePayrollRun(id);
  async function reload() {
    const { data } = await run.refetch({ throwOnError: true });
    if (!data || data.method === 'FULL') throw new Error('Could not load the payroll run.');
    return data;
  }
  // 400: the address has something that is no id at all.
  if (run.isLoadingError && [400, 404].includes((run.error as { response?: { status?: number } }).response?.status ?? 0)) {
    return <EmptyState icon="file" title="There is no such run" body="Go on from the list of runs." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />;
  }
  return (
    <Loaded query={run}>
      {(data) => (
        <>
          {data.method === 'FULL' ? <MonthRun run={data} /> : <Run run={data} canManage={canManage} onReload={reload} />}
          {run.isRefetchError && <LoadProblem what="newest version of this run" error={run.error} onRetry={() => void run.refetch()} />}
        </>
      )}
    </Loaded>
  );
}

/** The people named in a STAFF_NOT_CALCULATED refusal, when the server sent them. */
function notCalculatedOf(err: unknown): NotCalculated[] | null {
  const details = (err as { response?: { data?: { error?: { details?: unknown } } } }).response?.data?.error?.details;
  const list = Array.isArray(details) ? details : (details as { notCalculated?: unknown } | null | undefined)?.notCalculated;
  return Array.isArray(list) && list.length > 0 ? (list as NotCalculated[]) : null;
}

type RunProps = {
  run: PayrollRun;
  /** The right to change payroll. What it allows with this run now is in the run. */
  canManage: boolean;
  /** Reads the run again from the server; fails when it cannot be read. */
  onReload: () => Promise<PayrollRun>;
};

/** One run: its payslips, who is left out, and the steps from draft to paid. Only a draft can be changed. */
function Run({ run, canManage, onReload }: RunProps) {
  const generate = useGeneratePayroll();
  const review = useReviewPayrollRun();
  const [built, setBuilt] = useState<GenerateResult | null>(null);
  const [notice, setNotice] = useState('');
  /** The people named in the open "Send for review" window, and whether the server had others; null while it is closed. */
  const [reviewing, setReviewing] = useState<{ people: NotCalculated[]; changed: boolean } | null>(null);
  /** The totals shown in the open "Approve" window. Kept as shown, so what is approved is what was read. */
  const [approving, setApproving] = useState<Approving | null>(null);
  const exporting = useExportRun();
  const [checking, setChecking] = useState(false);
  const [returning, setReturning] = useState(false);
  const [paying, setPaying] = useState(false);
  /** Only who: the payslip itself is always the newest one. */
  const [openId, setOpenId] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);

  const actions = run.actions ?? (canManage ? ACTIONS[run.status] : []);
  const may = (action: RunAction) => actions.includes(action);
  const editable = may('generate');
  // A draft that still holds hidden pay can be built again, which takes that pay out, but not sent.
  const canReview = may('review');
  const notCalculated = run.notCalculated ?? [];
  const payGaps = run.payGaps ?? [];
  const payslips = run.payslips ?? [];
  const opened = payslips.find((payslip) => payslip.id === openId);
  const addingTo = payslips.find((payslip) => payslip.id === addingId);
  const canReturn = may('return');
  const label = periodLabel(run);

  // A window whose step is over is closed for good. Only hiding it would open it again, by itself and with old names
  // or totals, once the run is back at that step.
  if (reviewing && !canReview) setReviewing(null);
  if (approving && !may('approve')) setApproving(null);
  if (returning && !canReturn) setReturning(false);
  if (paying && !may('pay')) setPaying(false);
  if (addingId && !editable) setAddingId(null);

  async function onExport() {
    if (!checkExportAllowed()) return;
    try {
      const { content, name } = await exporting.mutateAsync(run.id);
      downloadCsv(name ?? `payroll-${monthOf(run)}.csv`, content);
    } catch (err) {
      showActionError({ message: getApiErrorMessage(err, 'Could not export the salaries') });
    }
  }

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

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label }]}
        title={label}
        badge={<Badge status={RUN_STATUS[run.status]} />}
        actions={(
          <>
            {editable && (
              <>
                <Button look={payslips.length ? 'secondary' : 'primary'} icon={payslips.length ? 'refresh' : undefined} busy={generate.isPending && 'Building'} onClick={() => void onBuild()}>Build payslips</Button>
                {canReview && <Button look={payslips.length ? 'primary' : 'secondary'} disabled={generate.isPending} busy={checking && 'Checking'} onClick={() => void openReview()}>Send for review</Button>}
              </>
            )}
            {canReturn && <Button look="secondary" onClick={() => { setNotice(''); setReturning(true); }}>Send back to draft</Button>}
            {may('approve') && (
              <Button
                disabled={run.netTotal === undefined}
                onClick={() => setApproving({ grossTotal: run.grossTotal, deductionsTotal: run.deductionsTotal, netTotal: String(run.netTotal), employeeCount: run.employeeCount ?? 0, reviewedAt: run.reviewedAt ?? undefined })}
              >
                Approve
              </Button>
            )}
            {may('pay') && <Button disabled={run.netTotal === undefined} onClick={() => { setNotice(''); setPaying(true); }}>Pay the run</Button>}
            {run.status === 'PAID' && payslips.length > 0 && <Button look="secondary" icon="download" busy={exporting.isPending && 'Exporting'} disabled={exporting.isPending} onClick={() => void onExport()}>Export</Button>}
          </>
        )}
      />
      <Stepper step={STEP[run.status]} />
      {notice && <Banner tone="danger" title={notice} />}
      <RunState run={run} canReturn={canReturn} canApprove={may('approve')} />
      {editable && built && <BuildReport result={built} />}
      <OwnerOnlyNote count={run.ownerOnlyCount ?? 0} payslips={payslips} />

      {notCalculated.length > 0 && (
        <NamedCard testId="not-calculated" title={`Not calculated: ${people(notCalculated.length)}`} text="They get no payslip in this run.">
          <NotCalculatedList items={notCalculated} linksFor={run} />
        </NamedCard>
      )}
      {/* Worked out from today's pay, so it says nothing about payslips that are out of date. */}
      {payGaps.length > 0 && !run.outOfDate && (
        <NamedCard testId="pay-gaps" title={`Days without pay: ${people(payGaps.length)}`} text="They get a payslip, but no earning is set for some of the days they were employed this month.">
          <PayGapList items={payGaps} linksFor={run} />
        </NamedCard>
      )}

      {payslips.length > 0 ? (
        <>
          <div className="flex flex-wrap gap-4">
            <Tile title="Staff" value={run.employeeCount ?? payslips.length} caption="payslips" icon="people" />
            <Tile title="Gross" value={rupees(run.grossTotal)} caption="earnings" icon="plus" />
            <Tile title="Deductions" value={rupees(run.deductionsTotal)} caption="taken off" icon="minus" />
            <Tile title="Net" value={rupees(run.netTotal)} caption={run.status === 'PAID' ? 'paid' : 'to pay'} icon="check-circle" tone="violet" />
          </div>
          <PayslipTable run={run} payslips={payslips} onOpen={setOpenId} onAdd={editable ? setAddingId : undefined} />
        </>
      ) : <EmptyState icon="file" title="No payslips yet" body={editable ? 'Build them from pay structures.' : 'There is nothing to show for this month.'} />}

      {reviewing && (
        <Confirm
          title={`Send the ${label} run for review?`}
          confirmLabel={reviewing.people.length ? 'Send without them' : 'Send for review'}
          busyLabel="Sending"
          busy={review.isPending}
          onClose={() => setReviewing(null)}
          onConfirm={() => void onReview(reviewing.people)}
        >
          {reviewing.changed && <Banner tone="danger" title="The list changed while this window was open. Check it again." />}
          {reviewing.people.length > 0 && (
            <>
              <p className="hr-body">{reviewing.people.length === 1 ? 'This person gets' : `These ${reviewing.people.length} people get`} no payslip in this run:</p>
              <NotCalculatedList items={reviewing.people} />
            </>
          )}
          <p className="hr-body">The numbers cannot be changed while the run is in review.</p>
        </Confirm>
      )}
      {approving && <ApproveRun run={run} shown={approving} onNotice={setNotice} onClose={() => setApproving(null)} />}
      {returning && <ReturnRunDialog run={run} onClose={() => setReturning(false)} onRunMoved={setNotice} />}
      {paying && <PayRunDialog run={run} onClose={() => setPaying(false)} onRunMoved={setNotice} />}
      {addingTo && <AddLineDialog payslip={addingTo} label={label} onClose={() => setAddingId(null)} />}
      {opened && <PayslipDialog payslip={opened} label={label} editable={editable} onClose={() => setOpenId(null)} />}
    </>
  );
}

type Approving = { grossTotal?: string; deductionsTotal?: string; netTotal: string; employeeCount: number; reviewedAt?: string };

/** The yes to a run in review. `shown`: the totals as they were read when the window opened. */
function ApproveRun({ run, shown, onNotice, onClose }: { run: PayrollRun; shown: Approving; onNotice: (text: string) => void; onClose: () => void }) {
  const approve = useApprovePayrollRun();
  const outOfDate = useOutOfDate(run);

  async function submit() {
    onNotice('');
    try {
      await approve.mutateAsync({ runId: run.id, expectedNetTotal: shown.netTotal, reviewedAt: shown.reviewedAt, ...outOfDate.sent });
      showActionSuccess({ message: 'Run approved' });
    } catch (err: unknown) {
      if (outOfDate.isAskedBy(err)) return;
      if (getApiErrorCode(err) === 'RUN_TOTAL_CHANGED') {
        // The server says which of two things happened: the total moved on, or the payslips no longer add up to it.
        onNotice(`The run was not approved. ${getApiErrorMessage(err, 'Its total has changed.')} The newest numbers are shown below.`);
      } else {
        showActionError({ message: getApiErrorMessage(err, 'Could not approve the run') });
      }
    }
    onClose();
  }
  return (
    <Confirm title={`Approve the ${periodLabel(run)} run?`} confirmLabel="Approve" busyLabel="Approving" busy={approve.isPending} isReady={outOfDate.isReady} onClose={onClose} onConfirm={() => void submit()}>
      <DetailList>
        <DetailRow label="Staff">{shown.employeeCount}</DetailRow>
        <DetailRow label="Gross">{rupees(shown.grossTotal)}</DetailRow>
        <DetailRow label="Deductions">{rupees(shown.deductionsTotal)}</DetailRow>
        <DetailRow label="Net to pay">{rupees(shown.netTotal)}</DetailRow>
      </DetailList>
      <Banner tone="info" title="No money moves now" message="Paying the run is a separate step. Until then it can be sent back to draft with a reason." />
      {outOfDate.question}
    </Confirm>
  );
}

function RunState({ run, canReturn, canApprove }: { run: PayrollRun; canReturn: boolean; canApprove: boolean }) {
  const isDraft = run.status === 'DRAFT';
  return (
    <>
      {run.outOfDate && (
        <div data-testid="out-of-date">
          <Banner
            tone="warning"
            title={isDraft ? 'Staff or pay changed after these payslips were built.' : 'Staff or pay changed after this run was sent for review.'}
            message={isDraft
              ? 'Build the payslips again before you send the run for review.'
              : 'The payslips below do not have these changes. To include them, send the run back to draft and build the payslips again.'}
          />
        </div>
      )}
      {isDraft && run.returnReason && (
        <Banner tone="neutral" title={`Sent back to draft${run.returnedAt ? ` on ${formatRegionalDate(run.returnedAt)}` : ''}`} message={<span className="whitespace-pre-wrap break-words">{run.returnReason}</span>} />
      )}
      {run.status === 'REVIEW' && (canReturn
        ? <Banner tone="info" title="Waiting for approval" message={`The numbers are fixed. To change something, send the run back to draft.${canApprove ? '' : ' Only the Owner can approve it.'}`} />
        : <Banner tone="neutral" title="Waiting for approval" message="You can see this run. The Owner approves it." />)}
      {run.status === 'APPROVED' && <Banner tone="success" title="Approved" message="The payslips are fixed. Pay the staff from your bank, then record the payment here." />}
      {run.status === 'PAID' && run.paymentReference && (
        <Banner tone="success" title={`Paid${run.paymentDate ? ` on ${formatDate(run.paymentDate)}` : ''}`} message={<span className="break-words">Bank reference: {run.paymentReference}</span>} />
      )}
    </>
  );
}

function NamedCard({ testId, title, text, children }: { testId: string; title: string; text: string; children: ReactNode }) {
  return (
    <Card data-testid={testId} aria-label={title} className="p-5">
      <h2 className="hr-headline">{title}</h2>
      <p className="hr-sub mb-3 mt-1 text-hr-muted">{text}</p>
      {children}
    </Card>
  );
}

function PayslipTable({ run, payslips, onOpen, onAdd }: { run: PayrollRun; payslips: Payslip[]; onOpen: (id: string) => void; onAdd?: (id: string) => void }) {
  const isOwn = useOwnRecord();
  const columns: Column<Payslip>[] = [
    { key: 'name', header: 'Employee', cell: (row) => <PersonCell name={row.employee.name} sub={row.employee.employeeCode} onOpen={() => onOpen(row.id)} /> },
    { key: 'gross', header: 'Gross', width: 130, right: true, cell: (row) => rupees(row.gross) },
    { key: 'deductions', header: 'Deductions', width: 130, right: true, cell: (row) => rupees(row.deductions) },
    { key: 'net', header: 'Net', width: 130, right: true, cell: (row) => <span className="font-semibold">{rupees(row.net)}</span> },
    { key: 'lines', header: 'Lines', width: 70, right: true, cell: (row) => row.lines.length },
    ...(onAdd ? [{ key: 'actions', header: <span className="sr-only">Actions</span>, width: 120, right: true, cell: (row: Payslip) => !isOwn(row.employee) && <Button look="secondary" size="small" icon="plus" aria-label={`Add a line for ${row.employee.name}`} onClick={() => onAdd(row.id)}>Add line</Button> }] : []),
  ];
  return <DataTable caption={`Payslips for ${periodLabel(run)}`} columns={columns} rows={payslips} rowKey={(row) => row.id} onOpen={(row) => onOpen(row.id)} />;
}

/** What the last build did. The people not calculated are in the run's own list below it. */
function BuildReport({ result }: { result: GenerateResult }) {
  const removed = result.removed ?? [];
  const notCalculated = result.notCalculated ?? [];
  return (
    <div data-testid="build-report">
      <Banner
        tone="success"
        title={`Payslips built for ${people(result.created)}.`}
        message={(removed.length > 0 || notCalculated.length > 0) && (
          <>
            {removed.length > 0 && (
              <>
                <span className="block">Taken out of this run:</span>
                {removed.map((r) => (
                  <span key={r.employeeId} className="block pl-3">
                    {r.name} ({r.employeeCode}){r.manualLines > 0 ? `, together with ${r.manualLines} typed ${r.manualLines === 1 ? 'line' : 'lines'}` : ''}
                  </span>
                ))}
              </>
            )}
            {notCalculated.length > 0 && <span className="block">{people(notCalculated.length)} not calculated. The names and reasons are below.</span>}
          </>
        )}
      />
    </div>
  );
}

/** One payslip, line by line. In a draft the lines typed by hand can be taken out again. */
function PayslipDialog({ payslip, label, editable, onClose }: { payslip: Payslip; label: string; editable: boolean; onClose: () => void }) {
  const removeLine = useRemovePayslipLine();
  const [removing, setRemoving] = useState<PayslipLine | null>(null);
  const isOwn = useIsOwnRecord(payslip.employee);

  async function remove(line: PayslipLine) {
    try {
      await removeLine.mutateAsync(line.id);
      showActionSuccess({ message: 'Line removed' });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not remove the line') });
    } finally {
      setRemoving(null);
    }
  }

  if (removing && editable) {
    return (
      <Confirm title={`Remove ${removing.name}?`} subtitle={`${payslip.employee.name}, ${rupees(removing.amount)}`} confirmLabel="Remove line" busyLabel="Removing" danger busy={removeLine.isPending} onClose={() => setRemoving(null)} onConfirm={() => void remove(removing)}>
        <p className="hr-body">The totals of the payslip and the run change with it.</p>
      </Confirm>
    );
  }
  return (
    <Modal title={payslip.employee.name} subtitle={`${payslip.employee.employeeCode}, ${label}`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      {([['EARNING', 'Earnings'], ['DEDUCTION', 'Deductions']] as const).map(([type, title]) => {
        const lines = payslip.lines.filter((line) => line.type === type);
        return lines.length > 0 && (
          <section key={type}>
            <h3 className="hr-headline mb-3">{title}</h3>
            <ul className="rounded-hr-control border border-hr-line">
              {lines.map((line) => (
                <li key={line.id} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="hr-sub min-w-0 flex-1 break-words">{line.name}{line.isManual && <span className="hr-caption ml-2 rounded-full bg-hr-subtle px-2 py-0.5 text-hr-muted">Typed</span>}</span>
                  <span className="hr-sub-strong tabular-nums">{rupees(line.amount)}</span>
                  {line.isManual && editable && !isOwn && <Button look="tertiary" size="small" aria-label={`Remove ${line.name} from ${payslip.employee.name}`} onClick={() => setRemoving(line)}>Remove</Button>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <DetailList><DetailRow label="Net pay">{rupees(payslip.net)}</DetailRow></DetailList>
      {editable && isOwn && <Note icon="info">This is your own payslip. Only the Owner can add a line or take one out.</Note>}
    </Modal>
  );
}
