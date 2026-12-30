import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { useRunBank } from '@/hooks/use-bank-pay';
import { useRunPayments, type RunPayment, type RunPayments } from '@/hooks/use-run-payments';
import type { FullRun } from '@/hooks/use-payroll';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { stampText } from '../../attendance/clock';
import { formatDate } from '../../data/dates';
import { Badge, Banner, Button, Card, CardTitle, LoadProblem, Note } from '../../ui/basics';
import { RowMenu } from '../../ui/dialogs';
import { Loaded } from '../../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../../ui/table';
import { people, periodLabel, rupees } from '../payroll-format';
import { ChangePaymentDialog, type PaymentStep } from './ChangePaymentDialog';
import { FileDialog } from './FileDialog';
import { PayDialog } from './PayDialog';
import { accountText, capital, fileText, HOW, named, namesApart, STATE, sumOf } from './payment-text';
import { RecordDialog } from './RecordDialog';
import { SettleDialog } from './SettleDialog';

/** `onNotice`: what stopped a step. It stands above this part, which goes away when the run went back to draft meanwhile. */
type PartProps = { run: FullRun; onNotice: (sentence: string) => void; onPayslips: () => void };

/** Who of an approved run is still to be paid, and who was. */
export function PaymentsPart({ run, onNotice, onPayslips }: PartProps) {
  const payments = useRunPayments(run.id);
  return (
    <>
      {payments.isRefetchError && <LoadProblem what="newest version of this list" error={payments.error} onRetry={() => void payments.refetch()} />}
      {/* An old list pays somebody twice, so without the newest one nobody does anything. */}
      <Loaded query={payments}>{(data) => <Lists run={run} onNotice={onNotice} onPayslips={onPayslips} data={payments.isRefetchError ? { ...data, mayRecord: false, mayMakeFile: false } : data} />}</Loaded>
    </>
  );
}

const person: Column<RunPayment> = { key: 'name', header: 'Employee', cell: ({ employee }) => <PersonCell name={employee.name} sub={employee.employeeCode} to={`/hr/employees/${employee.id}`} />, sortBy: ({ employee }) => employee.name };
const amount: Column<RunPayment> = { key: 'amount', header: 'Amount', width: 120, right: true, cell: (row) => <span className="font-semibold">{rupees(row.amount)}</span>, sortBy: (row) => Number(row.amount) };

type Open = { window: 'record' | 'file' | 'pay'; payments: RunPayment[] } | { window: PaymentStep; payment: RunPayment } | { window: 'PAID' | 'NOT_PAID'; payment: RunPayment } | null;

const isChange = (open: NonNullable<Open>): open is { window: PaymentStep; payment: RunPayment } => 'payment' in open && open.window !== 'PAID' && open.window !== 'NOT_PAID';

function Lists({ run, onNotice, onPayslips, data }: PartProps & { data: RunPayments }) {
  const navigate = useNavigate();
  const { payments, payslipsLeft = [], files, mayRecord, mayMakeFile, seesAccounts, made, withOwner, paid } = data;
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  /** With the files as they were when the window opened. */
  const [open, setOpen] = useState<(Open & { files: RunPayments['files'] }) | null>(null);
  const [toPay, others] = [payments.filter(({ state }) => state === 'OPEN'), payments.filter(({ state }) => state !== 'OPEN')];
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  const bank = useRunBank(run.id, isOwner);
  const withBank = payments.filter(({ state }) => state === 'SENT');
  // When the bank has answered about some, the run itself can be another one by now.
  const sentBefore = useRef(withBank.length);
  const qc = useQueryClient();
  useEffect(() => {
    if (withBank.length < sentBefore.current) void qc.invalidateQueries({ queryKey: ['payroll'] });
    sentBefore.current = withBank.length;
  }, [withBank.length, qc]);
  // Somebody else may have paid or held one of them since it was ticked.
  const chosen = toPay.filter(({ id }) => ticked.has(id));
  const [toRecord, toFile] = [chosen.filter(({ mayChange }) => mayChange), chosen.filter(({ mayPutInFile }) => mayPutInFile)];
  const toSend = toRecord.filter(({ accountNow, problem }) => accountNow && !problem);
  const canTick = (payment: RunPayment) => (mayRecord && payment.mayChange) || (mayMakeFile && payment.mayPutInFile);
  const ofState = (state: RunPayment['state']) => payments.filter((payment) => payment.state === state);
  function show(next: NonNullable<Open>) {
    onNotice('');
    setOpen({ ...next, files });
  }
  /** The list was another one, so whoever was ticked on it has to be ticked again. */
  function startAgain(sentence: string) {
    onNotice(sentence);
    setTicked(new Set());
  }
  const close = () => setOpen(null);

  const stepsFor = ({ state }: RunPayment): [PaymentStep, string][] => {
    if (state === 'OPEN') return [['hold', 'Hold this salary']];
    if (state === 'HELD') return [['release', 'Release it']];
    return state === 'PAID' ? [['CAME_BACK', 'It came back'], ['MISTAKE', 'Recorded by mistake']] : [];
  };
  /** What the Owner can say of a payment about which the app has no last word from the bank. */
  const settleFor = ({ state, bank: asked }: RunPayment): ['PAID' | 'NOT_PAID', string][] =>
    (isOwner && state === 'SENT' && (asked?.status === 'AT_BANK' || asked?.status === 'AWAITING_APPROVAL')
      // While it waits for its approval the bank can still pay it.
      ? [['PAID', 'The bank paid it'], ...(asked.status === 'AT_BANK' ? [['NOT_PAID', 'The bank did not pay it'] as ['NOT_PAID', string]] : [])]
      : []);
  const menu: Column<RunPayment>[] = mayRecord || (isOwner && withBank.length > 0) ? [{
    key: 'menu', header: <span className="sr-only">Actions</span>, width: 48, right: true,
    cell: (payment) => {
      const steps = [...(mayRecord && payment.mayChange ? stepsFor(payment) : []), ...settleFor(payment)];
      return steps.length > 0 && <RowMenu name={payment.employee.name} items={steps.map(([step, label]) => ({ label, onSelect: () => show({ window: step, payment }) }))} />;
    },
  }] : [];
  const waiting: Column<RunPayment>[] = [
    person,
    ...(seesAccounts ? [{
      key: 'account', header: 'Account', width: 260,
      cell: (payment: RunPayment) => {
        const { account, accountNow, upi, problem, fileId, other } = payment;
        return (
          <>
            {problem ? <span className="block text-hr-danger">{problem}</span> : accountNow && <span className="block">{capital(accountText(accountNow))}</span>}
            {upi && <span className="hr-foot block text-hr-muted">UPI {upi}</span>}
            {fileId && <span className="hr-foot block">Stands in {fileText(files, fileId)}{account && account.id !== accountNow?.id && `, which pays to the account ${accountText(account)}`}</span>}
            {other && <span className="hr-foot block text-hr-warning">{other}</span>}
            {(payment.bank?.status === 'REJECTED' || payment.bank?.status === 'RETURNED') && <span className="hr-foot block wrap-anywhere text-hr-danger">The bank did not pay it{payment.bank.message ? `: ${payment.bank.message}` : '.'}</span>}
          </>
        );
      },
    }] : [{ key: 'file', header: 'Bank file', width: 220, cell: ({ fileId, other }: RunPayment) => (fileId ? `Stands in ${fileText(files, fileId)}` : other) }]),
    amount, ...menu,
  ];
  const recorded: Column<RunPayment>[] = [
    person, { key: 'state', header: 'Status', width: 180, cell: ({ state }) => <Badge status={STATE[state]} /> },
    { key: 'details', header: 'Details', width: 260, cell: (payment) => <Details payment={payment} files={files} /> }, amount, ...menu,
  ];
  const [ofWaiting, ofRecorded] = [usePages(toPay, waiting, 'waiting', 25), usePages(others, recorded, 'recorded', 25)];
  const hasOwnTicked = chosen.some(({ isOwn, mayChange }) => isOwn && !mayChange);

  return (
    <>
      {!made && <Banner tone="warning" title="This run was approved before payments were recorded here." message="The Owner sends it back and approves it again." />}
      {withOwner && <Note icon="lock">Part of this run is with the Owner.</Note>}
      {made && payments.length === 0 && !withOwner && <Banner tone="info" title="Nobody gets money from this run." />}
      {made && payments.length > 0 && (
        <p role="status" className="hr-sub">
          {paid === 'ALL' ? 'Everybody is paid. ' : `To pay: ${people(toPay.length)}, ${rupees(sumOf(toPay))}. `}{withBank.length > 0 && `With the bank: ${people(withBank.length)}, ${rupees(sumOf(withBank))}. `}Paid: {people(ofState('PAID').length)}, {rupees(sumOf(ofState('PAID')))}. Held: {ofState('HELD').length}.
        </p>
      )}
      {payslipsLeft.length > 0 && (
        <Banner
          tone="info"
          title={`Payslips that have still to be given out: ${named(namesApart(payslipsLeft, payments.map(({ employee }) => employee)))}`}
          message="No payment gives them out: these people are paid already, or get no money from this run."
          action={run.actions?.includes('release') && <Button look="secondary" size="small" onClick={onPayslips}>Open the payslips</Button>}
        />
      )}
      {toPay.length > 0 && (
        <>
          {(mayRecord || mayMakeFile) && (
            <div className="flex flex-wrap items-center gap-3">
              {/* A table ticks one page at a time. */}
              {toPay.length > ofWaiting.size && <Button look="tertiary" size="small" onClick={() => setTicked(new Set(toPay.filter(canTick).map(({ id }) => id)))}>Tick everybody</Button>}
              {mayMakeFile && <Button look="secondary" size="small" icon="download" disabled={toFile.length === 0} onClick={() => show({ window: 'file', payments: toFile })}>Make a bank file{toFile.length > 0 && ` (${toFile.length})`}</Button>}
              {bank?.mayPay && <Button size="small" disabled={toSend.length === 0} onClick={() => show({ window: 'pay', payments: toSend })}>Pay from bank{toSend.length > 0 && ` (${toSend.length})`}</Button>}
              {mayRecord && <Button size="small" look={bank?.mayPay ? 'secondary' : 'primary'} disabled={toRecord.length === 0} onClick={() => show({ window: 'record', payments: toRecord })}>Record payment{toRecord.length > 0 && ` (${toRecord.length})`}</Button>}
              <p className="hr-foot text-hr-muted">{hasOwnTicked ? 'The Owner records your own payment.' : chosen.length === 0 ? 'Tick the people first.' : ''}</p>
            </div>
          )}
          <DataTable
            caption={`Still to pay for ${periodLabel(run)}`} columns={waiting} rows={ofWaiting.rows} rowKey={({ id }) => id} sorting={ofWaiting.sorting}
            onOpen={({ employee }) => navigate(`/hr/employees/${employee.id}`)}
            selection={mayRecord || mayMakeFile ? {
              keys: ticked, onChange: setTicked, labelOf: (id) => toPay.find((one) => one.id === id)?.employee.name ?? '', canSelect: (id) => toPay.some((one) => one.id === id && canTick(one)),
            } : undefined}
          >
            {toPay.length > 8 && <Pagination pager={ofWaiting} />}
          </DataTable>
        </>
      )}
      {others.length > 0 && (
        <DataTable caption={`Paid, held and undone for ${periodLabel(run)}`} columns={recorded} rows={ofRecorded.rows} rowKey={({ id }) => id} sorting={ofRecorded.sorting} onOpen={({ employee }) => navigate(`/hr/employees/${employee.id}`)}>
          {others.length > 8 && <Pagination pager={ofRecorded} />}
        </DataTable>
      )}
      {files.length > 0 && <Files files={files} />}
      {open?.window === 'record' && <RecordDialog run={run} payments={open.payments} files={open.files} givesPayslips={open.payments.some(({ givesPayslip }) => givesPayslip)} onClose={close} onOld={startAgain} />}
      {open?.window === 'file' && <FileDialog run={run} payments={open.payments} files={open.files} filesNow={files} onMade={() => setTicked(new Set())} onClose={close} onOld={startAgain} />}
      {open?.window === 'pay' && bank && <PayDialog run={run} bank={bank} payments={open.payments} files={open.files} onSent={() => setTicked(new Set())} onClose={close} onOld={startAgain} />}
      {(open?.window === 'PAID' || open?.window === 'NOT_PAID') && <SettleDialog payment={open.payment} as={open.window} onClose={close} onOld={startAgain} />}
      {open && isChange(open) && <ChangePaymentDialog run={run} payment={open.payment} step={open.window} files={open.files} onClose={close} onOld={startAgain} />}
    </>
  );
}

/** How it was paid, and what came after. */
function Details({ payment: { state, how, paidOn, reference, undoneOn, reason, fileId, account, upi, bank }, files }: { payment: RunPayment; files: RunPayments['files'] }) {
  const to = how === 'UPI' ? upi && ` to ${upi}` : account?.ending && ` to the account ending ${account.ending}`;
  return (
    <>
      {how && <span className="block">{fileId ? `By ${fileText(files, fileId)}` : HOW[how]}{to}{paidOn && `, ${formatDate(paidOn)}`}</span>}
      {reference && <span className="hr-foot block break-words text-hr-muted">Reference: {reference}</span>}
      {undoneOn && <span className="hr-foot block">{state === 'CAME_BACK' ? 'Came back on' : 'Noticed on'} {formatDate(undoneOn)}</span>}
      {reason && <span className="hr-foot block wrap-anywhere text-hr-muted">{reason}</span>}
      {state === 'SENT' && account?.ending && <span className="block">To the account ending {account.ending}</span>}
      {state === 'SENT' && bank?.status === 'AWAITING_APPROVAL' && <span className="hr-foot block">Approve it in your bank's own internet banking.</span>}
      {bank?.message && (state === 'SENT' || state === 'PAID' || state === 'CAME_BACK') && <span className="hr-foot block wrap-anywhere text-hr-warning">{bank.message}</span>}
    </>
  );
}

const FORMAT: Record<string, string> = { xlsx: 'Excel', csv: 'CSV' };

/** Every file that was made. One that was not uploaded yet can still pay people. */
function Files({ files }: { files: RunPayments['files'] }) {
  return (
    <Card aria-label="Files">
      <CardTitle>Files</CardTitle>
      <ul>
        {files.map(({ id, no, own, format, people: count, total, gone, by, at }) => (
          <li key={id} className="hr-sub border-t border-hr-pressed px-4 py-3">
            <p>{own ? 'Your own file' : 'File'} {no}, {FORMAT[format] ?? format}, made by {by}, {stampText(at)}.{count !== null && ` ${people(count)}, ${rupees(total)}.`}</p>
            {gone > 0 && <p className="mt-1 text-hr-warning">{gone} of these people {gone === 1 ? 'is' : 'are'} not paid by this file any more. If it was not uploaded yet, do not upload it.</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
