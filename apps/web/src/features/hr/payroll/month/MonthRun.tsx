import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { usePayInputs, type InputPerson, type PayInputs } from '@/hooks/use-pay-inputs';
import { useExportRun, useGeneratePayroll, type FullPayslip, type FullPayslipLine, type FullRun, type GenerateResult, type PayslipNote } from '@/hooks/use-payroll';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { downloadCsv } from '@/lib/csv';
import { checkExportAllowed } from '@/lib/export-gate';
import { formatRegionalDate } from '@/lib/format-money';
import { hasPermission } from '@/lib/permissions';
import { activeSupportSessionId } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';
import { addMonths, daysInMonth, formatDate, formatMonth, longDate, longDayText } from '../../data/dates';
import { useIsOwnerOrHr, useOwnRecord } from '../../door/use-hr-can';
import { salaryTabPath } from '../../employees/form-link';
import { Badge, Banner, Button, ButtonLink, Card, DetailList, DetailRow, EmptyState, LoadProblem, Note, TextLink, Tile } from '../../ui/basics';
import { Modal } from '../../ui/dialogs';
import { FilterChips, SelectField, TextField } from '../../ui/fields';
import { Loaded, PageHeader, Segmented } from '../../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../../ui/table';
import { useParam } from '../../ui/use-param';
import { useSearchBox } from '../../ui/use-search-box';
import { ReleasePayslips } from '../../payslips/ReleasePayslips';
import { OwnerOnlyNote } from '../OwnerOnlyNote';
import { companyToday, isOtherRun, kindInName, monthOf, noTotalText, people as peopleText, rupees, titleOfRun } from '../payroll-format';
import { PaymentsPart } from '../payments/PaymentsPart';
import { ReturnRunDialog } from '../ReturnRunDialog';
import { ApproveDialog } from '../run/ApproveDialog';
import { CheckPart } from '../run/CheckPart';
import { longDay, NOT_BOOKED as NOT_BOOKED_TEXT, NOTHING_IN_BOOKS } from '../run/check-text';
import { DeleteDraftDialog } from '../run/OtherRunDialogs';
import { RunInputsCard } from '../run/RunInputs';
import { useTicks } from '../run/use-ticks';
import { RUN_STATUS } from '../RunsPage';
import { CompanyCard, CompanySection } from './CompanyPart';
import { MonthCloseLink } from './ClosedDaysPart';
import { closedText, mayTypeNow, typedText } from './input-text';
import { InputsDrawer } from './InputsDrawer';
import { countedText, daysText, GROUP_TEXT, lineText, netChangeText } from './line-text';
import { isUnanswered } from './unanswered';

type Part = 'Inputs' | 'Check' | 'Payslips' | 'Payments';
/** Whether the server has the steps after the draft. An older one says no day for the salaries. */
const hasSteps = ({ payDue }: FullRun) => payDue !== undefined;
const isDone = ({ status }: FullRun) => status === 'APPROVED' || status === 'PAID';
/**
 * There is nothing to check any more once a run is approved, and then people can be paid. An older server does not say who is. While the
 * new payroll is switched off what was typed is closed, but people have to be paid all the same.
 */
const partsOf = (run: FullRun, isOff: boolean): Part[] => [
  ...(isOff ? [] : ['Inputs' as const]), ...(!isOff && hasSteps(run) && !isDone(run) ? ['Check' as const] : []), 'Payslips', ...(run.paid !== undefined && isDone(run) ? ['Payments' as const] : []),
];

/** A run of the new payroll: what is typed for its month, what has to be checked, the payslips that come out of it, and its steps. */
export function MonthRun({ run }: { run: FullRun }) {
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const month = monthOf(run);
  const label = formatMonth(month);
  const title = titleOfRun(run);
  const isOther = isOtherRun(run);
  const isOwnRecord = useOwnRecord();
  // Of a leaver or an extra run: what is typed for the run itself comes with its own month.
  const inputs = usePayInputs(month, run.ownerOnly, isOther ? run.id : '');
  const generate = useGeneratePayroll();
  const [params, setParams] = useSearchParams();
  const inAddress = params.get('part');
  /** Nobody stays open: the same word in the address opens a payslip in one part and the inputs of the person in the other. */
  const setPart = (chosen: Part) => setParams((now) => {
    const next = new URLSearchParams(now);
    next.set('part', chosen);
    next.delete('open');
    return next;
  });
  const [built, setBuilt] = useState<GenerateResult | null>(null);
  const [refusal, setRefusal] = useState<unknown>(null);
  // While it is switched off, a run can only be looked at.
  const isOff = inputs.data === null;
  const may = (action: 'generate' | 'approve' | 'return') => run.actions?.includes(action) ?? false;
  const parts = partsOf(run, isOff);
  // Whoever has to say yes starts with what to read before it.
  const start: Part = run.status === 'REVIEW' && may('approve') ? 'Check' : isDone(run) ? 'Payments' : 'Inputs';
  const part = [inAddress, start].flatMap((wanted) => parts.find((one) => one === wanted) ?? [])[0] ?? 'Payslips';
  const hasPayslips = run.payslips.length > 0;
  const openPeople = run.notCalculated ?? [];
  const [ticks, setTicks] = useTicks(run);
  const [asking, setAsking] = useState<{ step: 'approve'; reviewedAt: string; knowsBooks: boolean } | { step: 'return' } | { step: 'delete' } | null>(null);
  /** What stopped the last step. */
  const [notice, setNotice] = useState('');
  // A window whose step is over is closed for good, so that it does not open again by itself once the run is back there.
  if (asking && asking.step !== 'delete' && !may(asking.step)) setAsking(null);
  function ask(step: typeof asking) {
    setNotice('');
    setAsking(step);
  }

  async function calculate() {
    setBuilt(null);
    setRefusal(null);
    try {
      setBuilt(await generate.mutateAsync(run.id));
      setPart('Payslips');
    } catch (error: unknown) {
      setRefusal(error);
    }
  }
  const mayCalculate = may('generate');
  // The one thing that keeps somebody with the right to it from calculating a draft while the new payroll is on.
  const isWithoutDays = !mayCalculate && canManage && !activeSupportSessionId() && run.status === 'DRAFT' && !!inputs.data;
  const isLost = refusal !== null && isUnanswered(refusal);
  const button = (name: string) => mayCalculate && <Button size={hasPayslips ? 'small' : 'large'} busy={generate.isPending && 'Calculating'} onClick={() => void calculate()}>{name}</Button>;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: title }]}
        title={title}
        browserTitle={isOther ? title : label}
        badge={<Badge status={run.status === 'APPROVED' && run.paid === 'PART' ? 'run-part' : RUN_STATUS[run.status]} />}
        subtitle={run.payDue || run.lastDay ? <DueText run={run} /> : undefined}
        actions={(
          <>
            {!hasPayslips && button('Calculate')}
            {/* Their own last pay is for the Owner. An extra run with them among others is not. */}
            {isOther && run.status === 'DRAFT' && !isOff && canManage && !(run.type === 'LEAVER' && run.people?.some(isOwnRecord)) && !activeSupportSessionId() && <Button look="secondary" onClick={() => ask({ step: 'delete' })}>Delete this draft</Button>}
            {/* Whoever may approve has it beside the yes. */}
            {may('return') && !may('approve') && <Button look="secondary" onClick={() => ask({ step: 'return' })}>Send back to draft</Button>}
            {run.status === 'PAID' && hasPayslips && <ExportButton run={run} />}
          </>
        )}
      />
      {run.ownerOnly && <Banner tone="neutral" icon="lock" title="Only you see this run. For everybody else it does not exist." />}
      {notice && <Banner tone="danger" title={notice} />}
      {isOff && <Banner tone="warning" title={`The new payroll is switched off for your company at the moment${parts.includes('Payments') ? '. The people of this run can still be paid.' : ', so this run waits.'}`} />}
      {run.paid === undefined && <Banner tone="info" title="Payments are not ready on the website yet. Pay nobody by this run." />}
      {!hasSteps(run) && <Banner tone="info" title="This run cannot be sent for review yet." />}
      {(!isOff || isDone(run)) && <RunState run={run} mayApprove={may('approve')} />}
      {isDone(run) && <BooksState run={run} />}
      {isWithoutDays && <Banner tone="warning" title="Nobody has chosen yet where the days of a month come from." message="Choose it on Pay setup first." action={<ButtonLink look="secondary" size="small" to="/hr/payroll/setup">Open Pay setup</ButtonLink>} />}
      {/* Payslips that are up to date say it themselves. */}
      {isLost && !(hasPayslips && !run.outOfDate) && <Banner tone="warning" title="No answer came. Look below whether it was calculated." />}
      {refusal !== null && !isLost && !isWithoutDays && (
        <Banner
          tone="danger"
          title="The run was not calculated"
          message={getApiErrorMessage(refusal, 'Try again.')}
          action={getApiErrorCode(refusal) === 'DAYS_FROM' && <ButtonLink look="secondary" size="small" to="/hr/payroll/setup">Open Pay setup</ButtonLink>}
        />
      )}
      {run.outOfDate && run.status === 'DRAFT' && <Banner tone="warning" title="Something changed since this was calculated." message="The payslips and totals below do not have it yet." action={button('Calculate again')} />}
      {built && !run.outOfDate && <Report result={built} openCount={openPeople.length} />}
      {hasPayslips && (
        <>
          <div className="flex flex-wrap gap-4">
            <Tile title="Staff" value={run.employeeCount ?? run.payslips.length} caption={run.employeeCount !== undefined && run.employeeCount !== run.payslips.length ? 'people' : 'payslips'} icon="people" />
            <Tile title="Gross" value={rupees(run.grossTotal)} caption="earnings" icon="plus" />
            <Tile title="Deductions" value={rupees(run.deductionsTotal)} caption="taken off" icon="minus" />
            <Tile title="Net" value={rupees(run.netTotal)} caption="after deductions" icon="check-circle" tone="violet" />
          </div>
          {run.netTotal === null && <Note icon="lock">{noTotalText(run.hiddenSinceCount)}</Note>}
        </>
      )}
      {parts.length > 1 && <Segmented label="Part of the run" value={part} onChange={setPart} options={parts} />}
      {part === 'Check' && <CheckPart run={run} ticks={ticks} onTicks={setTicks} onApprove={(reviewedAt, knowsBooks) => ask({ step: 'approve', reviewedAt, knowsBooks })} onReturn={() => ask({ step: 'return' })} />}
      {part === 'Payments' && <PaymentsPart run={run} onNotice={setNotice} onPayslips={() => setPart('Payslips')} />}
      {part === 'Payslips' && <Payslips run={run} label={label} isOff={isOff} />}
      {part === 'Inputs' && (
        <>
          {inputs.isRefetchError && <LoadProblem what="newest version of this list" error={inputs.error} onRetry={() => void inputs.refetch()} />}
          <Loaded query={inputs}>{(data) => data && (isOther ? <OtherInputs run={run} inputs={data} read={inputs.refetch} /> : <Inputs run={run} inputs={data} read={inputs.refetch} />)}</Loaded>
        </>
      )}
      {asking?.step === 'approve' && <ApproveDialog run={run} reviewedAt={asking.reviewedAt} knowsBooks={asking.knowsBooks} onClose={() => setAsking(null)} onRefused={setNotice} />}
      {asking?.step === 'delete' && <DeleteDraftDialog run={run} onClose={() => setAsking(null)} />}
      {asking?.step === 'return' && <ReturnRunDialog run={run} onClose={() => setAsking(null)} onRunMoved={setNotice} />}
    </>
  );
}

/** When the pay is due, and of a last pay for which day it is. An extra run is due on no day. Before there are payments nobody is told to pay by it. */
function DueText({ run: { type, status, paid, lastDay, payDue } }: { run: FullRun }) {
  const isLeaver = type === 'LEAVER';
  const day = payDue && longDayText(payDue);
  const isLate = !!payDue && paid !== undefined && status === 'APPROVED' && paid !== 'ALL' && payDue < companyToday();
  const due = day && (paid === undefined ? `${isLeaver ? 'Due' : 'Salaries are due'} on ${day}` : `Pay by ${day}`);
  const text = isLeaver && lastDay ? [`Last working day ${longDate(lastDay)}.`, ...(due ? [`${due}.`] : [])].join(' ') : due;
  return <span className={isLate ? 'text-hr-danger' : undefined}>{text}</span>;
}

/** Whether the entry of an approved run stands in the books. */
function BooksState({ run: { books } }: { run: FullRun }) {
  const text = books && { NOT_IN_USE: '', NOT_BOOKED: NOT_BOOKED_TEXT, WILL_BOOK: '', BEFORE_START: '', BOOKED: `In the books on ${longDay(books.day)}.`, NO_ENTRY: 'The books do not have this run.', NOTHING: NOTHING_IN_BOOKS }[books.state];
  return text ? <p className="hr-sub text-hr-muted">{text}</p> : null;
}

/** The people and totals that this person sees, once the run is paid. */
function ExportButton({ run }: { run: FullRun }) {
  const exporting = useExportRun();
  const isOwner = useAuthStore((s) => s.user?.role === 'OWNER');
  // Not each export of a month is for others. That of HR's run has whoever was hidden since only for the Owner.
  const mark = run.ownerOnly ? '-own' : isOwner && run.hiddenSinceCount ? '-with-hidden-pay' : '';
  async function save() {
    if (!checkExportAllowed()) return;
    try {
      const { content, name } = await exporting.mutateAsync(run.id);
      downloadCsv(name ?? `payroll-${monthOf(run)}${kindInName(run)}${mark}.csv`, content);
    } catch (error: unknown) {
      showActionError({ message: getApiErrorMessage(error, 'Could not export the salaries') });
    }
  }
  return <Button look="secondary" icon="download" busy={exporting.isPending && 'Exporting'} onClick={() => void save()}>Export</Button>;
}

/** Of a leaver or an extra run: what is typed for the run itself, and for each month that it can pay. */
function OtherInputs({ run, inputs, read }: InputsProps) {
  const ofRun = monthOf(run);
  const months = inputs.run?.months ?? [];
  const [inAddress, setMonth] = useParam('of', ofRun);
  const month = [inAddress, ofRun].find((one) => months.includes(one)) ?? months.at(-1) ?? ofRun;
  const isOwn = month === inputs.month;
  const others = usePayInputs(month, run.ownerOnly, run.id);
  return (
    <>
      {inputs.run?.people.map((typed) => {
        const person = inputs.people.find(({ employee }) => employee.id === typed.employeeId);
        return person && <RunInputsCard key={typed.employeeId} run={run} typed={typed} employee={person.employee} mayType={person.mayType && run.status === 'DRAFT'} />;
      })}
      {run.type === 'EXTRA' && <Note icon="info">The pay of an open month comes with its monthly run, and what is typed for that month too.</Note>}
      {months.length > 1 && <SelectField label="Month" value={month} onChange={setMonth} options={months.map((one) => ({ value: one, label: formatMonth(one) }))} className="w-full sm:w-[280px]" />}
      {/* Only a month that this run pays: what is typed for another one would count elsewhere. */}
      {months.length > 0 && (isOwn ? <Inputs run={run} inputs={inputs} read={read} /> : <Loaded query={others}>{(data) => data && <Inputs key={month} run={run} inputs={data} read={others.refetch} />}</Loaded>)}
    </>
  );
}

/** Where the run stands, for everybody who sees it. */
function RunState({ run: { status, outOfDate, returnReason, returnedAt, cannotApprove, paid, paymentDate, paymentReference }, mayApprove }: { run: FullRun; mayApprove: boolean }) {
  if (status === 'DRAFT') {
    return returnReason
      ? <Banner tone="neutral" title={`Sent back to draft${returnedAt ? ` on ${formatRegionalDate(returnedAt)}` : ''}`} message={<span className="whitespace-pre-wrap break-words">{returnReason}</span>} />
      : null;
  }
  if (status === 'PAID') return <Banner tone="success" title={`Paid${paymentDate ? `, the last one on ${formatDate(paymentDate)}` : ''}`} message={paymentReference && <span className="break-words">Reference: {paymentReference}</span>} />;
  if (status === 'APPROVED') {
    return <Banner tone="success" title="Approved" message={`The payslips are fixed. Only the Owner can send the run back to draft${paid === undefined ? '' : ', and only until somebody is paid'}.`} />;
  }
  return (
    <>
      {!mayApprove && <Banner tone="info" title="Waiting for approval" message={cannotApprove} />}
      {outOfDate && <Banner tone="warning" title="Something changed since this run was sent for review." message="The numbers below do not have it. To take it in, send the run back and calculate again." />}
    </>
  );
}

/** What the calculation did. `openCount`: how many are not calculated now; who they are, and why, stands in the lists of the payslips. */
function Report({ result: { created, removed }, openCount }: { result: GenerateResult; openCount: number }) {
  return (
    <Banner
      tone="success"
      title={`Calculated for ${peopleText(created)}.`}
      message={(removed.length > 0 || openCount > 0) && (
        <>
          {removed.length > 0 && <span className="block">Taken out of this run: {removed.map(({ name, employeeCode }) => `${name} (${employeeCode})`).join(', ')}.</span>}
          {openCount > 0 && <span className="block">{peopleText(openCount)} not calculated. The names and reasons are under Payslips.</span>}
        </>
      )}
    />
  );
}

type InputsProps = { run: FullRun; inputs: PayInputs; read: () => Promise<{ data?: PayInputs | null; error?: unknown }> };

function Inputs({ run, inputs: { month, daysFrom, people }, read }: InputsProps) {
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const [typed, setTyped, search] = useSearchBox();
  const [openId, setOpen] = useParam('open');
  const isClosed = run.status !== 'DRAFT';
  const wasApproved = people.some(({ state }) => state === 'APPROVED');
  const wanted = search.toLowerCase();
  const found = people.filter(({ employee: { name, employeeCode } }) => `${name} ${employeeCode}`.toLowerCase().includes(wanted));
  // The server says whose hours are missing.
  const missing = new Set((run.notCalculated ?? []).filter(({ reason }) => reason === 'HOURS_MISSING').map(({ employeeId }) => employeeId));
  const columns: Column<InputPerson>[] = [
    { key: 'name', header: 'Employee', cell: ({ employee }) => <PersonCell name={employee.name} sub={employee.employeeCode} onOpen={() => setOpen(employee.id)} /> },
    { key: 'days', header: 'Days', width: 130, cell: ({ employedDays, state }) => (
      <>
        {employedDays ? `${employedDays} of ${daysInMonth(month)} days` : 'Not in the payroll of this month'}
        {state === 'NOT_PAID' && employedDays > 0 && <span className="hr-foot block text-hr-warning">Not paid yet</span>}
      </>
    ) },
    ...(daysFrom === 'ATTENDANCE' ? [{ key: 'closed', header: 'From attendance', cell: ({ closed }: InputPerson) => closed && closedText(closed) }] : []),
    {
      key: 'typed', header: 'Typed',
      cell: ({ employee, inputs, changedAfter, collectOutside }) => (
        <>
          {inputs.length > 0 && <span className="block">{typedText(inputs)}</span>}
          {missing.has(employee.id) && <span className="block text-hr-danger">Hours are missing</span>}
          {collectOutside && <span className="hr-foot block text-hr-warning">{rupees(collectOutside)} too much was paid, and no run takes it back</span>}
          {changedAfter && <span className="hr-foot block text-hr-muted">A number was changed after the approval</span>}
        </>
      ),
    },
    ...(canManage && (!isClosed || people.some((person) => mayTypeNow(person, isClosed) !== 'NOTHING')) ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 100, right: true,
      cell: (person: InputPerson) => {
        const { employee, mayType } = person;
        if (!mayType) return <span className="hr-foot text-hr-muted">The Owner types this.</span>;
        const may = mayTypeNow(person, isClosed);
        if (may === 'NOTHING') return null;
        const label = may === 'NUMBERS' ? 'Put right' : 'Type in';
        return <Button look="secondary" size="small" aria-label={`${label} for ${employee.name}`} onClick={() => setOpen(employee.id)}>{label}</Button>;
      },
    }] : []),
  ];
  const pager = usePages(found, columns, search, 25);
  // A link can open somebody whom the search leaves out.
  const inOrder = found.some(({ employee }) => employee.id === openId) ? found : people;
  return (
    <>
      {canManage && wasApproved && <Banner tone="info" title={`The payroll of ${formatMonth(month)} is approved.`} message="A number that you put right here does not change it. Which run settles the difference stands in the window of each person." />}
      {daysFrom === 'ATTENDANCE' && <Note icon="calendar">The days and hours come from the closed month. Only earnings and deductions are typed here, and the hours of days before attendance began. <MonthCloseLink month={month} /></Note>}
      {people.length === 0 ? (
        run.ownerOnly
          ? <EmptyState icon="people" title={`Nobody is in your own run of ${formatMonth(month)}`} body="The people whose pay you hid are listed here." />
          : <EmptyState icon="people" title={`Nobody works here in ${formatMonth(month)}`} body="Everybody who works here in the month is listed here." />
      ) : (
        <>
          <TextField type="search" label="Search people" hideLabel leading="search" placeholder="Search people" value={typed} onChange={setTyped} className="w-full sm:w-[280px]" />
          {found.length === 0
            ? <EmptyState icon="people" title="Nobody found" body="Nobody in this month fits the search." action={<Button look="secondary" onClick={() => setTyped('')}>Show everybody</Button>} />
            : (
              <DataTable caption={`Typed for ${formatMonth(month)}`} columns={columns} rows={pager.rows} rowKey={({ employee }) => employee.id} onOpen={({ employee }) => setOpen(employee.id)}>
                {found.length > 8 && <Pagination pager={pager} />}
              </DataTable>
            )}
        </>
      )}
      {/* Also when nobody is left in the list: the window says what was refused. */}
      {openId && <InputsDrawer month={month} people={inOrder} openId={openId} isClosed={isClosed} isOwnRun={run.ownerOnly} runType={run.type} read={read} onOpen={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}

type PayslipColumns = { onOpen: (payslip: FullPayslip) => void; monthText: (payslip: FullPayslip) => string; notesOf: (payslip: FullPayslip) => PayslipNote[]; isCompared: boolean };

const amountColumns = (isCompared: boolean): Column<FullPayslip>[] => [
  { key: 'gross', header: 'Gross', width: 120, right: true, cell: ({ gross }) => rupees(gross) },
  { key: 'deductions', header: 'Deductions', width: 120, right: true, cell: ({ deductions }) => rupees(deductions) },
  { key: 'net', header: 'Net', width: 120, right: true, cell: ({ net }) => <span className="font-semibold">{rupees(net)}</span> },
  ...(isCompared ? [
    { key: 'before', header: 'Last month', width: 120, right: true, cell: ({ lastMonthNet }: FullPayslip) => rupees(lastMonthNet) },
    { key: 'change', header: 'Change', width: 120, right: true, cell: ({ net, lastMonthNet }: FullPayslip) => netChangeText(net, lastMonthNet) },
  ] : []),
];

const payslipColumns = ({ onOpen, monthText, notesOf, isCompared }: PayslipColumns): Column<FullPayslip>[] => [
  {
    key: 'name', header: 'Employee',
    cell: (payslip) => (
      <>
        <PersonCell name={payslip.employee.name} sub={[payslip.employee.employeeCode, monthText(payslip)].filter(Boolean).join(', ')} onOpen={() => onOpen(payslip)} />
        {notesOf(payslip).map(({ code, text, link }) => (
          <span key={code + text} className={cn('hr-foot mt-1 block', code === 'NEGATIVE_NET' ? 'text-hr-danger' : 'text-hr-warning')}>
            {text} <TextLink to={link} aria-label={`Open ${payslip.employee.name}`}>Open</TextLink>
          </span>
        ))}
      </>
    ),
  },
  ...amountColumns(isCompared),
];

function Payslips({ run, label, isOff }: { run: FullRun; label: string; isOff: boolean }) {
  const { payslips, payGaps = [], ownerOnlyCount = 0, outOfDate, actions, employer, status, elsewhere = [] } = run;
  const notCalculated = run.notCalculated ?? [];
  /** The employee, because a point of the check leads here before anybody knows the payslip. */
  const [openId, setOpen] = useParam('open');
  const isApproved = status === 'APPROVED' || status === 'PAID';
  const inOrder = [...payslips].sort((a, b) => a.employee.name.localeCompare(b.employee.name) || a.employee.employeeCode.localeCompare(b.employee.employeeCode) || (a.month ?? '').localeCompare(b.month ?? ''));
  const ofRun = monthOf(run);
  const hasSeveral = ({ employeeId }: FullPayslip) => payslips.filter((one) => one.employeeId === employeeId).length > 1;
  /** Said where somebody has more than one payslip, or one of another month than the run. */
  const monthText = (payslip: FullPayslip) => (payslip.month && (payslip.month !== ofRun || hasSeveral(payslip)) ? formatMonth(payslip.month) : '');
  // The person is enough in the address, unless they have several.
  const open = (payslip: FullPayslip) => setOpen(hasSeveral(payslip) ? payslip.id : payslip.employeeId);
  // They are of now, so they say nothing about payslips that are out of date.
  const notesOf = ({ notes = [] }: FullPayslip) => (outOfDate || isOff ? [] : notes);
  const withNotes = inOrder.filter((payslip) => notesOf(payslip).length > 0);
  const [wanted, setWanted] = useState<'all' | 'noted'>('all');
  const show = withNotes.length > 0 ? wanted : 'all';
  const isCompared = payslips.some(({ lastMonthNet }) => lastMonthNet !== undefined);
  const columns = payslipColumns({ onOpen: open, monthText, notesOf, isCompared });
  const pager = usePages(show === 'noted' ? withNotes : inOrder, columns, show, 25);
  const ofPerson = payslips.filter(({ employeeId }) => employeeId === openId);
  const opened = payslips.find(({ id }) => id === openId) ?? ofPerson.find(({ month }) => month === ofRun) ?? ofPerson[0];
  const canDecideForAll = useIsOwnerOrHr() && notCalculated.filter(({ reason }) => reason === 'NOT_DECIDED' || reason === 'PT_NOT_DECIDED').length > 1;
  return (
    <>
      {!run.ownerOnly && !isOtherRun(run) && <OwnerOnlyNote count={ownerOnlyCount} payslips={payslips} run={run} />}
      {/* While the new payroll is off the pages behind the names are closed. */}
      {notCalculated.length > 0 && !isOff && (
        <NamedList title={`Not calculated: ${peopleText(notCalculated.length)}`} text="They get no payslip in this run. A name leads to where it is put right." action={canDecideForAll && <ButtonLink look="secondary" size="small" to="/hr/payroll/covers?show=open">Decide for everybody</ButtonLink>}>
          {notCalculated.map(({ employeeId, name, employeeCode, text, link }) => <li key={employeeId}><TextLink to={link}>{name}</TextLink> <span className="text-hr-muted">({employeeCode}): {text}</span></li>)}
        </NamedList>
      )}
      {elsewhere.length > 0 && (
        <NamedList title={`In another run: ${peopleText(elsewhere.length)}`} text={`${label} of these people is in another run, so it is not in this one.`}>
          {elsewhere.map(({ id, name, runId }) => <li key={id}><TextLink to={`/hr/payroll/runs/${runId}`}>{name}</TextLink></li>)}
        </NamedList>
      )}
      {/* Worked out from the pay of now, so it says nothing about payslips that are out of date. */}
      {payGaps.length > 0 && !outOfDate && !isOff && (
        <NamedList title={`Days without pay: ${peopleText(payGaps.length)}`} text="They get a payslip, but no earning is set for some of the days they were employed this month.">
          {payGaps.map(({ employeeId, name, employeeCode, unpaidDays }) => <li key={employeeId}><TextLink to={salaryTabPath(employeeId)}>{name}</TextLink> <span className="text-hr-muted">({employeeCode}): {unpaidDays} {unpaidDays === 1 ? 'day' : 'days'} without pay</span></li>)}
        </NamedList>
      )}
      {employer && <CompanyCard paid={employer} />}
      {withNotes.length > 0 && <FilterChips label="Which payslips" value={show} onChange={setWanted} options={[{ value: 'all', label: 'All payslips' }, { value: 'noted', label: 'To look at', count: withNotes.length }]} />}
      {payslips.length > 0 && isApproved ? <ReleasePayslips run={run} payslips={inOrder} amounts={amountColumns(isCompared)} monthText={monthText} onOpen={open} /> : payslips.length > 0
        ? <DataTable caption={`Payslips for ${label}`} columns={columns} rows={pager.rows} rowKey={({ id }) => id} onOpen={open}>{pager.total > 8 && <Pagination pager={pager} />}</DataTable>
        : <EmptyState icon="file" title="No payslips yet" body={actions?.includes('generate') ? 'Type what the month brought, then calculate.' : 'There is nothing to show for this month.'} />}
      {openId && !opened && <Banner tone="info" title={run.netTotal === null ? 'There is no payslip to show here.' : 'This person has no payslip in this run.'} />}
      {opened && <PayslipDialog payslip={opened} label={opened.month ? formatMonth(opened.month) : label} before={formatMonth(addMonths(monthOf(run), -1))} onClose={() => setOpen(null)} />}
    </>
  );
}

function NamedList({ title, text, action, children }: { title: string; text: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card aria-label={title} className="p-5">
      <h2 className="hr-headline">{title}</h2>
      <p className="hr-sub mb-3 mt-1 text-hr-muted">{text}</p>
      <ul className="hr-sub max-h-60 list-disc space-y-1 overflow-y-auto pl-5">{children}</ul>
      {action && <div className="mt-3">{action}</div>}
    </Card>
  );
}

const SIDES: [FullPayslipLine['type'], string][] = [['EARNING', 'Earnings'], ['DEDUCTION', 'Deductions']];

/** One payslip, and below each line what it comes from. `before`: the month before, as it is written. */
function PayslipDialog({ payslip: { employee, lines, net, employer, wages, causes = [], facts, holdsMonth }, label, before, onClose }: { payslip: FullPayslip; label: string; before: string; onClose: () => void }) {
  return (
    <Modal title={employee.name} subtitle={`${employee.employeeCode}, ${label}`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      {holdsMonth === false && <Note icon="info">This is not the normal pay of {label}.</Note>}
      {facts && (
        <DetailList>
          {facts.designation && <DetailRow label="Designation">{facts.designation}</DetailRow>}
          {facts.department && <DetailRow label="Department">{facts.department}</DetailRow>}
          {facts.shop && <DetailRow label="Shop">{facts.shop}</DetailRow>}
          <DetailRow label="Days">{daysText(facts.days)}</DetailRow>
        </DetailList>
      )}
      {SIDES.map(([type, title]) => {
        const ofType = lines.filter((line) => line.type === type);
        return ofType.length > 0 && (
          <section key={type}>
            <h3 className="hr-headline mb-3">{title}</h3>
            <ul className="rounded-hr-control border border-hr-line">
              {ofType.map((line) => (
                <li key={line.id} className="flex items-start gap-3 border-t border-hr-pressed px-4 py-3 first:border-t-0">
                  <div className="min-w-0 flex-1">
                    <p className="hr-body-medium break-words">{line.name}</p>
                    <p className="hr-foot wrap-anywhere text-hr-muted">{[lineText(line), ...(line.wageGroup && line.source !== 'ARREARS' ? [GROUP_TEXT[line.wageGroup]] : [])].join(' · ')}</p>
                  </div>
                  <span className="hr-body-medium shrink-0">{rupees(line.amount)}</span>
                </li>
              ))}
            </ul>
            {type === 'EARNING' && wages && <p className="hr-foot mt-3 text-hr-muted">What counts for PF and ESI: {countedText(wages)}</p>}
          </section>
        );
      })}
      <DetailList><DetailRow label="Net pay">{rupees(net)}</DetailRow></DetailList>
      {causes.length > 0 && (
        <section>
          <h3 className="hr-headline mb-3">Compared with {before}</h3>
          <ul className="hr-sub list-disc space-y-1 pl-5">{causes.map((cause) => <li key={cause}>{cause}</li>)}</ul>
        </section>
      )}
      {employer && <CompanySection paid={employer} />}
    </Modal>
  );
}
