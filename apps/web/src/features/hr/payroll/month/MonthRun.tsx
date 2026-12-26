import { useState, type ReactNode } from 'react';
import { useCovers } from '@/hooks/use-employee-pay';
import { usePayInputs, type InputPerson, type PayInputs } from '@/hooks/use-pay-inputs';
import { useGeneratePayroll, type FullPayslip, type FullPayslipLine, type FullRun, type GenerateResult, type PayslipNote } from '@/hooks/use-payroll';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { activeSupportSessionId } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';
import { daysInMonth, formatMonth } from '../../data/dates';
import { useIsOwnerOrHr } from '../../door/use-hr-can';
import { salaryTabPath } from '../../employees/form-link';
import { Badge, Banner, Button, ButtonLink, Card, DetailList, DetailRow, EmptyState, LoadProblem, TextLink, Tile } from '../../ui/basics';
import { Modal } from '../../ui/dialogs';
import { FilterChips, TextField } from '../../ui/fields';
import { Loaded, PageHeader, Segmented } from '../../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../../ui/table';
import { useParam } from '../../ui/use-param';
import { useSearchBox } from '../../ui/use-search-box';
import { ReleasePayslips } from '../../payslips/ReleasePayslips';
import { OwnerOnlyNote } from '../OwnerOnlyNote';
import { monthOf, people as peopleText, rupees } from '../payroll-format';
import { RUN_STATUS } from '../RunsPage';
import { CompanyCard, CompanySection } from './CompanyPart';
import { typedText } from './input-text';
import { InputsDrawer } from './InputsDrawer';
import { countedText, GROUP_TEXT, lineText } from './line-text';
import { isUnanswered } from './unanswered';

const PARTS = ['Inputs', 'Payslips'] as const;
type Part = (typeof PARTS)[number];

/** A run of the new payroll: what is typed for its month, and the payslips that come out of it. */
export function MonthRun({ run }: { run: FullRun }) {
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const month = monthOf(run);
  const label = formatMonth(month);
  const inputs = usePayInputs(month);
  const generate = useGeneratePayroll();
  const [inAddress, setPart] = useParam('part', PARTS[0]);
  const [built, setBuilt] = useState<GenerateResult | null>(null);
  const [refusal, setRefusal] = useState<unknown>(null);
  // While it is switched off, a run can only be looked at.
  const isOff = inputs.data === null;
  const part: Part = isOff || inAddress === 'Payslips' ? 'Payslips' : 'Inputs';
  const hasPayslips = run.payslips.length > 0;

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
  const mayCalculate = run.actions?.includes('generate');
  // The one thing that keeps somebody with the right to it from calculating a draft while the new payroll is on.
  const isWithoutDays = !mayCalculate && canManage && !activeSupportSessionId() && run.status === 'DRAFT' && !!inputs.data;
  const isLost = refusal !== null && isUnanswered(refusal);
  const button = (name: string) => mayCalculate && <Button size={hasPayslips ? 'small' : 'large'} busy={generate.isPending && 'Calculating'} onClick={() => void calculate()}>{name}</Button>;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label }]}
        title={label}
        badge={<Badge status={RUN_STATUS[run.status]} />}
        actions={!hasPayslips && button('Calculate')}
      />
      {isOff
        ? <Banner tone="warning" title="The new payroll is switched off for your company at the moment, so this run waits." />
        : run.status === 'DRAFT' && (
          <Banner
            tone="info"
            title="This is a draft for comparing with your present payroll. It cannot be sent for review yet, so pay nobody by it."
            message={takenText(run) || undefined}
          />
        )}
      {!!inputs.data && run.status === 'DRAFT' && <OpenCovers month={month} />}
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
      {run.outOfDate && <Banner tone="warning" title="Something changed since this was calculated." message="The payslips and totals below do not have it yet." action={button('Calculate again')} />}
      {built && !run.outOfDate && <Report result={built} openCount={run.notCalculated.length} />}
      {hasPayslips && (
        <div className="flex flex-wrap gap-4">
          <Tile title="Staff" value={run.employeeCount ?? run.payslips.length} caption="payslips" icon="people" />
          <Tile title="Gross" value={rupees(run.grossTotal)} caption="earnings" icon="plus" />
          <Tile title="Deductions" value={rupees(run.deductionsTotal)} caption="taken off" icon="minus" />
          <Tile title="Net" value={rupees(run.netTotal)} caption="to pay" icon="check-circle" tone="violet" />
        </div>
      )}
      {!isOff && <Segmented label="Part of the run" value={part} onChange={setPart} options={PARTS} />}
      {part === 'Payslips' ? <Payslips run={run} label={label} isOff={isOff} /> : (
        <>
          {inputs.isRefetchError && <LoadProblem what="newest version of this list" error={inputs.error} onRetry={() => void inputs.refetch()} />}
          <Loaded query={inputs}>{(data) => data && <Inputs run={run} inputs={data} read={inputs.refetch} />}</Loaded>
        </>
      )}
    </>
  );
}

/** "PF is taken.": only what somebody is in here. A company can be registered for one of them or for none, and an old draft has neither. */
function takenText({ payslips, employer }: FullRun): string {
  const isTaken = (kind: 'PF' | 'ESI', paid: string | undefined) => Number(paid ?? 0) > 0 || payslips.some(({ lines }) => lines.some((line) => line.kind === kind));
  const taken = [...(isTaken('PF', employer?.pf) ? ['PF'] : []), ...(isTaken('ESI', employer?.esi) ? ['ESI'] : [])];
  return taken.length ? `${taken.join(' and ')} ${taken.length === 1 ? 'is' : 'are'} taken.` : '';
}

/** For whoever may decide: people of this month whose PF or ESI is decided, and for whom another answer is proposed that counts in it. */
function OpenCovers({ month }: { month: string }) {
  const isOwnerOrHr = useIsOwnerOrHr();
  const covers = useCovers({ month: '', onlyOpen: true }, isOwnerOrHr);
  if (covers.isError) return <LoadProblem what="list of open decisions about PF and ESI" error={covers.error} onRetry={() => void covers.refetch()} />;
  // Whoever has no decision at all stands under "Not calculated".
  const isOpen = (cover: { now: unknown; open: { month: string } | null } | null) => !!cover?.now && !!cover.open && cover.open.month <= month;
  const count = (covers.data?.people ?? []).filter(({ pf, esi, mayDecide, isPayHidden }) => mayDecide && !isPayHidden && (isOpen(pf) || isOpen(esi))).length;
  if (count === 0) return null;
  return (
    <Banner
      tone="warning"
      title={`For ${peopleText(count)} PF or ESI can change.`}
      message="Until you decide, the run uses what was decided before."
      action={<ButtonLink look="secondary" size="small" to="/hr/payroll/covers?show=open">Decide</ButtonLink>}
    />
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

function Inputs({ run, inputs: { month, people }, read }: InputsProps) {
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const [typed, setTyped, search] = useSearchBox();
  const [openId, setOpen] = useParam('open');
  const isClosed = run.status !== 'DRAFT';
  const wanted = search.toLowerCase();
  const found = people.filter(({ employee: { name, employeeCode } }) => `${name} ${employeeCode}`.toLowerCase().includes(wanted));
  // The server says whose hours are missing.
  const missing = new Set(run.notCalculated.filter(({ reason }) => reason === 'HOURS_MISSING').map(({ employeeId }) => employeeId));
  const columns: Column<InputPerson>[] = [
    { key: 'name', header: 'Employee', cell: ({ employee }) => <PersonCell name={employee.name} sub={employee.employeeCode} onOpen={() => setOpen(employee.id)} /> },
    { key: 'days', header: 'Days', width: 130, cell: ({ employedDays }) => (employedDays ? `${employedDays} of ${daysInMonth(month)} days` : 'Not in the payroll of this month') },
    {
      key: 'typed', header: 'Typed',
      cell: ({ employee, inputs }) => (
        <>
          {inputs.length > 0 && <span className="block">{typedText(inputs)}</span>}
          {missing.has(employee.id) && <span className="block text-hr-danger">Hours are missing</span>}
        </>
      ),
    },
    ...(canManage && !isClosed ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 100, right: true,
      cell: ({ employee, mayType }: InputPerson) => (mayType
        ? <Button look="secondary" size="small" aria-label={`Type in for ${employee.name}`} onClick={() => setOpen(employee.id)}>Type in</Button>
        : <span className="hr-foot text-hr-muted">The Owner types this.</span>),
    }] : []),
  ];
  const pager = usePages(found, columns, search, 25);
  // A link can open somebody whom the search leaves out.
  const inOrder = found.some(({ employee }) => employee.id === openId) ? found : people;
  return (
    <>
      {people.length === 0 ? <EmptyState icon="people" title={`Nobody works here in ${formatMonth(month)}`} body="Everybody who works here in the month is listed here." /> : (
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
      {openId && <InputsDrawer month={month} people={inOrder} openId={openId} isClosed={isClosed} read={read} onOpen={setOpen} onClose={() => setOpen(null)} />}
    </>
  );
}

const payslipColumns = (onOpen: (id: string) => void, notesOf: (payslip: FullPayslip) => PayslipNote[]): Column<FullPayslip>[] => [
  {
    key: 'name', header: 'Employee',
    cell: (payslip) => (
      <>
        <PersonCell name={payslip.employee.name} sub={payslip.employee.employeeCode} onOpen={() => onOpen(payslip.id)} />
        {notesOf(payslip).map(({ code, text, link }) => (
          <span key={code + text} className={cn('hr-foot mt-1 block', code === 'NEGATIVE_NET' ? 'text-hr-danger' : 'text-hr-warning')}>
            {text} <TextLink to={link} aria-label={`Open ${payslip.employee.name}`}>Open</TextLink>
          </span>
        ))}
      </>
    ),
  },
  { key: 'gross', header: 'Gross', width: 120, right: true, cell: ({ gross }) => rupees(gross) },
  { key: 'deductions', header: 'Deductions', width: 120, right: true, cell: ({ deductions }) => rupees(deductions) },
  { key: 'net', header: 'Net', width: 120, right: true, cell: ({ net }) => <span className="font-semibold">{rupees(net)}</span> },
];

function Payslips({ run, label, isOff }: { run: FullRun; label: string; isOff: boolean }) {
  const { payslips, notCalculated, payGaps = [], ownerOnlyCount = 0, outOfDate, actions, employer, status } = run;
  const isApproved = status === 'APPROVED' || status === 'PAID';
  /** Only who: the payslip itself is always the newest one. */
  const [openId, setOpenId] = useState<string | null>(null);
  const inOrder = [...payslips].sort((a, b) => a.employee.name.localeCompare(b.employee.name) || a.employee.employeeCode.localeCompare(b.employee.employeeCode));
  // They are of now, so they say nothing about payslips that are out of date.
  const notesOf = ({ notes = [] }: FullPayslip) => (outOfDate || isOff ? [] : notes);
  const withNotes = inOrder.filter((payslip) => notesOf(payslip).length > 0);
  const [wanted, setWanted] = useState<'all' | 'noted'>('all');
  const show = withNotes.length > 0 ? wanted : 'all';
  const columns = payslipColumns(setOpenId, notesOf);
  const pager = usePages(show === 'noted' ? withNotes : inOrder, columns, show, 25);
  const opened = payslips.find(({ id }) => id === openId);
  const canDecideForAll = useIsOwnerOrHr() && notCalculated.filter(({ reason }) => reason === 'NOT_DECIDED' || reason === 'PT_NOT_DECIDED').length > 1;
  return (
    <>
      <OwnerOnlyNote count={ownerOnlyCount} payslips={payslips} />
      {/* While the new payroll is off the pages behind the names are closed. */}
      {notCalculated.length > 0 && !isOff && (
        <NamedList title={`Not calculated: ${peopleText(notCalculated.length)}`} text="They get no payslip in this run. A name leads to where it is put right." action={canDecideForAll && <ButtonLink look="secondary" size="small" to="/hr/payroll/covers?show=open">Decide for everybody</ButtonLink>}>
          {notCalculated.map(({ employeeId, name, employeeCode, text, link }) => <li key={employeeId}><TextLink to={link}>{name}</TextLink> <span className="text-hr-muted">({employeeCode}): {text}</span></li>)}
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
      {payslips.length > 0 && isApproved ? <ReleasePayslips run={run} payslips={inOrder} onOpen={setOpenId} /> : payslips.length > 0
        ? <DataTable caption={`Payslips for ${label}`} columns={columns} rows={pager.rows} rowKey={({ id }) => id} onOpen={({ id }) => setOpenId(id)}>{pager.total > 8 && <Pagination pager={pager} />}</DataTable>
        : <EmptyState icon="file" title="No payslips yet" body={actions?.includes('generate') ? 'Type what the month brought, then calculate.' : 'There is nothing to show for this month.'} />}
      {opened && <PayslipDialog payslip={opened} label={label} onClose={() => setOpenId(null)} />}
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

/** One payslip, and below each line what it comes from. */
function PayslipDialog({ payslip: { employee, lines, net, employer, wages }, label, onClose }: { payslip: FullPayslip; label: string; onClose: () => void }) {
  return (
    <Modal title={employee.name} subtitle={`${employee.employeeCode}, ${label}`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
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
                    <p className="hr-foot wrap-anywhere text-hr-muted">{[lineText(line), ...(line.wageGroup ? [GROUP_TEXT[line.wageGroup]] : [])].join(' · ')}</p>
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
      {employer && <CompanySection paid={employer} />}
    </Modal>
  );
}
