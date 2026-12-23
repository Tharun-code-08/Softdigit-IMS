import { useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useHr, useHrSave } from '../api/hooks';
import { formatDay, formatMonth, formatRupees } from '../data/dates';
import type { LineKind, Payslip, PayrollRun } from '../data/types';
import { useMe } from '../me';
import { Badge, Banner, Button, ButtonLink, DetailList, DetailRow, EmptyState, TextLink, Tile } from '../ui/basics';
import { Stepper } from '../ui/charts';
import { CancelButton, Modal, Success } from '../ui/dialogs';
import { ChoiceCards, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { exportCsv } from './shared';

const STEP = { draft: 2, review: 3, approved: 5, paid: 5 } as const;

export function PayrollRunPage() {
  const { month = '' } = useParams();
  const runs = useHr('runs');
  return (
    <Loaded query={runs}>
      {(all) => {
        const run = all.find((item) => item.month === month);
        return run
          ? <Run key={run.month} run={run} />
          : <EmptyState icon="file" title="There is no run for this month" body="Start it from the list of runs." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />;
      }}
    </Loaded>
  );
}

function Run({ run }: { run: PayrollRun }) {
  const { company, canApprovePayroll } = useMe();
  /* The dialog in the address: `again`, `approve`, `pay`, `line` or `payslip`, the last two with a person. */
  const [ask, setAsk] = useParam('ask');
  const [who, setWho] = useParam('who');
  const build = useHrSave('buildPayslips', { done: 'Payslips built' });
  const review = useHrSave('sendForReview', { done: 'Sent for review' });
  const title = formatMonth(run.month);
  const built = run.payslips.length > 0;
  const byHand = run.payslips.filter((payslip) => payslip.lines.some((line) => line.byHand));
  const close = () => setAsk(null);
  const payslip = run.payslips.find((item) => item.employeeId === who);
  const openFor = (name: string, employeeId: string) => { setWho(employeeId); setAsk(name); };

  const actions: Record<PayrollRun['status'], ReactNode> = {
    draft: built ? (
      <>
        <Button look="secondary" icon="refresh" busy={build.busy && 'Building'} onClick={() => (byHand.length ? setAsk('again') : build.mutate(run.month))}>Build again</Button>
        <Button busy={review.busy && 'Sending'} onClick={() => review.mutate(run.month)}>Send for review</Button>
      </>
    ) : <Button busy={build.busy && 'Building'} onClick={() => build.mutate(run.month)}>Build payslips</Button>,
    review: (
      <>
        {canApprovePayroll && <ButtonLink look="secondary" to="/hr/payroll">Back to list</ButtonLink>}
        <Button disabled={!canApprovePayroll} onClick={() => setAsk('approve')}>Approve</Button>
      </>
    ),
    approved: <Button onClick={() => setAsk('pay')}>Pay the run</Button>,
    paid: <Button look="secondary" icon="download" onClick={() => exportRun(run)}>Export</Button>,
  };

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: title }]}
        title={title}
        badge={<Badge status={`run-${run.status}`} />}
        subtitle={`Payroll run for ${company}.${run.note ? ` ${run.note}` : ''}`}
        actions={actions[run.status]}
      />
      <Stepper step={STEP[run.status]} />
      <RunBanner run={run} canApprove={canApprovePayroll} />
      {built ? (
        <>
          <div className="flex gap-4">
            <Tile title="Staff" value={run.totals.staff} caption="payslips" icon="people" />
            <Tile title="Gross" value={formatRupees(run.totals.gross)} caption="earnings" icon="plus" />
            <Tile title="Deductions" value={formatRupees(run.totals.deductions)} caption="including PF and TDS" icon="minus" />
            <Tile title="Net" value={formatRupees(run.totals.net)} caption="to pay" icon="check-circle" tone="violet" />
          </div>
          <PayslipTable run={run} onLine={(id) => openFor('line', id)} onPayslip={(id) => openFor('payslip', id)} />
        </>
      ) : <EmptyState icon="file" title="No payslips yet" body="Build them from pay structures." />}

      {ask === 'again' && <BuildAgainDialog run={run} byHand={byHand} onClose={close} />}
      {ask === 'approve' && <ApproveDialog run={run} onClose={close} />}
      {ask === 'pay' && run.status === 'approved' && <PayDialog run={run} onClose={close} />}
      {ask === 'line' && payslip && <AddLineDialog run={run} payslip={payslip} onClose={close} />}
      {ask === 'payslip' && payslip && <PayslipDialog run={run} payslip={payslip} onClose={close} />}
    </>
  );
}

function RunBanner({ run, canApprove }: { run: PayrollRun; canApprove: boolean }) {
  const { paid, approved, skipped } = run;
  if (paid) return <Banner tone="success" title={`Paid on ${formatDay(paid.on)}`} message={`Reference ${paid.reference}. Employees can now open their payslip in the app.`} />;
  if (approved) return <Banner tone="success" title={`Approved by ${approved.by}`} message={`${formatDay(approved.at.slice(0, 10))}, ${approved.at.slice(11, 16)}. The payslips are locked.`} />;
  if (run.status === 'review') {
    return canApprove
      ? <Banner tone="info" title="Waiting for approval" message="Lines can still be added until the run is approved." />
      : <Banner tone="neutral" title="You can see this run but not approve it" message="Approving is for the Owner, an Admin or the Accountant." />;
  }
  if (!skipped.length) return null;
  const names = skipped.length === 1 ? skipped[0] : `${skipped.slice(0, -1).join(', ')} and ${skipped[skipped.length - 1]}`;
  return (
    <Banner
      tone="warning"
      title={`${skipped.length === 1 ? '1 person was' : `${skipped.length} people were`} skipped: no pay structure`}
      message={`${names} ${skipped.length === 1 ? 'has' : 'have'} no pay lines.`}
      action={<TextLink to="/hr/payroll/structures">Set pay structures</TextLink>}
    />
  );
}

function PayslipTable({ run, onLine, onPayslip }: { run: PayrollRun; onLine: (employeeId: string) => void; onPayslip: (employeeId: string) => void }) {
  const { canApprovePayroll } = useMe();
  const action = (row: Payslip) => {
    if (run.status === 'paid') return <Button look="secondary" size="small" icon="file" aria-label={`Payslip of ${row.name}`} onClick={() => onPayslip(row.employeeId)}>Payslip</Button>;
    if (run.status === 'approved' || (run.status === 'review' && !canApprovePayroll)) return <span className="hr-foot text-hr-muted">Locked</span>;
    return <Button look="secondary" size="small" icon="plus" aria-label={`Add a line for ${row.name}`} onClick={() => onLine(row.employeeId)}>Add line</Button>;
  };
  const columns: Column<Payslip>[] = [
    { key: 'name', header: 'Employee', cell: (row) => <PersonCell name={row.name} sub={row.employeeId} /> },
    { key: 'gross', header: 'Gross', width: 130, right: true, cell: (row) => formatRupees(row.gross) },
    { key: 'deductions', header: 'Deductions', width: 130, right: true, cell: (row) => formatRupees(row.deductions) },
    { key: 'net', header: 'Net', width: 130, right: true, cell: (row) => formatRupees(row.net) },
    { key: 'lines', header: 'Lines', width: 70, right: true, cell: (row) => row.lines.length },
    { key: 'actions', header: <span className="sr-only">Actions</span>, width: 110, right: true, cell: action },
  ];
  const { staff, gross, deductions, net, lines } = run.totals;
  return (
    <DataTable
      caption={`Payslips for ${formatMonth(run.month)}`}
      columns={columns}
      rows={run.payslips}
      rowKey={(row) => row.employeeId}
      foot={(
        <tfoot>
          <tr className="hr-sub-strong bg-hr-subtle tabular-nums [&>*]:px-2 [&>*]:py-3">
            <th scope="row" className="!pl-4 text-left font-semibold">{staff} {staff === 1 ? 'person' : 'people'}</th>
            {[formatRupees(gross), formatRupees(deductions), formatRupees(net), lines].map((value, index) => <td key={index} className="text-right">{value}</td>)}
            <td />
          </tr>
        </tfoot>
      )}
    />
  );
}

function exportRun(run: PayrollRun) {
  exportCsv(`payroll-${run.month}`, run.payslips, [
    { header: 'Employee number', value: (row) => row.employeeId },
    { header: 'Name', value: (row) => row.name },
    { header: 'Gross', value: (row) => row.gross },
    { header: 'Deductions', value: (row) => row.deductions },
    { header: 'Net', value: (row) => row.net },
  ]);
}

function BuildAgainDialog({ run, byHand, onClose }: { run: PayrollRun; byHand: Payslip[]; onClose: () => void }) {
  const build = useHrSave('buildPayslips', { done: 'Payslips built again' });
  const lines = byHand.flatMap((payslip) => payslip.lines.filter((line) => line.byHand));
  const kinds = [...new Set(lines.map((line) => line.name.split(' (')[0]))].join(', ');
  const names = byHand.map((payslip) => payslip.name);
  return (
    <Modal
      title="Build the payslips again?"
      subtitle={formatMonth(run.month)}
      busy={build.busy}
      onClose={onClose}
      footer={<><CancelButton busy={build.busy} onClick={onClose} /><Button look="danger" busy={build.busy && 'Building'} onClick={() => build.mutate(run.month, { onSuccess: onClose })}>Build again</Button></>}
    >
      <p className="hr-body">The payslips are worked out again from the pay structures.</p>
      {lines.length > 0 && (
        <Banner
          tone="warning"
          title={`${lines.length} ${lines.length === 1 ? 'line' : 'lines'} added by hand will be removed`}
          message={`${kinds} for ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`}.`}
        />
      )}
    </Modal>
  );
}

function ApproveDialog({ run, onClose }: { run: PayrollRun; onClose: () => void }) {
  const { canApprovePayroll } = useMe();
  const approve = useHrSave('approveRun');
  const [done, setDone] = useState(false);
  const title = formatMonth(run.month);
  const frame = { title: 'Approve this run?', subtitle: `${title}, ${run.totals.staff} payslips`, onClose };
  if (done) {
    return (
      <Modal {...frame} footer={<Button onClick={onClose}>Done</Button>}>
        <Success title="Payroll approved" body={`${title} is approved and its payslips are locked. No money has moved: paying the run is a separate step.`} reference={`RUN-${run.month}`} />
      </Modal>
    );
  }
  if (run.status !== 'review' || !canApprovePayroll) return null;
  return (
    <Modal
      {...frame}
      busy={approve.busy}
      footer={<><CancelButton busy={approve.busy} onClick={onClose} /><Button busy={approve.busy && 'Approving'} onClick={() => approve.mutate(run.month, { onSuccess: () => setDone(true) })}>Approve</Button></>}
    >
      <DetailList>
        <DetailRow label="Gross">{formatRupees(run.totals.gross)}</DetailRow>
        <DetailRow label="Deductions">{formatRupees(run.totals.deductions)}</DetailRow>
        <DetailRow label="Net to pay">{formatRupees(run.totals.net)}</DetailRow>
      </DetailList>
      <Banner tone="warning" title="After approval the payslips cannot be changed" message="There is no step back to review." />
    </Modal>
  );
}

function PayDialog({ run, onClose }: { run: PayrollRun; onClose: () => void }) {
  const pay = useHrSave('recordPayment', { done: 'Payment recorded' });
  const [reference, setReference] = useState('');
  return (
    <Modal
      title="Record the payment"
      subtitle={`${formatMonth(run.month)}, ${formatRupees(run.totals.net)} to ${run.totals.staff} people`}
      busy={pay.busy}
      onClose={onClose}
      onSubmit={() => pay.mutate({ month: run.month, reference }, { onSuccess: onClose })}
      footer={<><CancelButton busy={pay.busy} onClick={onClose} /><Button type="submit" busy={pay.busy && 'Recording'} disabled={pay.blocked}>Record payment</Button></>}
    >
      <TextField label="Payment reference" placeholder="NEFT-2026-12-0117" autoComplete="off" helper="Required. Up to 100 characters." value={reference} onChange={(value) => { pay.reset(); setReference(value); }} error={pay.fieldError('reference')} />
      <Banner tone="info" title="This records the payment. It does not move money" message="The reference and today’s date are saved on the run." />
    </Modal>
  );
}

const KINDS = [{ value: 'deduction', title: 'Deduction' }, { value: 'earning', title: 'Earning' }] as const;

function AddLineDialog({ run, payslip, onClose }: { run: PayrollRun; payslip: Payslip; onClose: () => void }) {
  const add = useHrSave('addPayslipLine', { done: 'Line added' });
  const [form, setForm] = useState({ name: '', kind: 'deduction' as LineKind, amount: '' });
  const set = (patch: Partial<typeof form>) => { add.reset(); setForm((now) => ({ ...now, ...patch })); };
  return (
    <Modal
      title="Add a line"
      subtitle={`${payslip.name}, ${formatMonth(run.month)}`}
      busy={add.busy}
      onClose={onClose}
      onSubmit={() => add.mutate({ month: run.month, employeeId: payslip.employeeId, ...form }, { onSuccess: onClose })}
      footer={<><CancelButton busy={add.busy} onClick={onClose} /><Button type="submit" busy={add.busy && 'Adding'} disabled={add.blocked}>Add line</Button></>}
    >
      <TextField label="Name" placeholder="TDS (income tax)" value={form.name} onChange={(name) => set({ name })} error={add.fieldError('name')} />
      <ChoiceCards legend="Kind of line" hideLegend columns={2} value={form.kind} onChange={(kind) => set({ kind })} choices={KINDS} />
      <TextField label="Amount" inputMode="decimal" placeholder="0" helper="Rupees. At least 0.01." value={form.amount} onChange={(amount) => set({ amount })} error={add.fieldError('amount')} />
      {run.status === 'draft' && <Banner tone="info" title="Building the payslips again removes lines added by hand" message="Add them after the last build." />}
    </Modal>
  );
}

function PayslipDialog({ run, payslip, onClose }: { run: PayrollRun; payslip: Payslip; onClose: () => void }) {
  return (
    <Modal title={payslip.name} subtitle={`${payslip.employeeId}, ${formatMonth(run.month)}`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      {(['earning', 'deduction'] as const).map((kind) => (
        <div key={kind}>
          <h3 className="hr-headline mb-3">{kind === 'earning' ? 'Earnings' : 'Deductions'}</h3>
          <DetailList>{payslip.lines.filter((line) => line.kind === kind).map((line) => <DetailRow key={line.name} label={line.name}>{formatRupees(line.amount)}</DetailRow>)}</DetailList>
        </div>
      ))}
      <DetailList><DetailRow label="Net pay">{formatRupees(payslip.net)}</DetailRow></DetailList>
    </Modal>
  );
}
