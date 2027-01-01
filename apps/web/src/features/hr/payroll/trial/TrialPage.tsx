import { useEffect, useState } from 'react';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { usePayTrial, type Trial, type TrialNumber, type TrialPerson } from '@/hooks/use-pay-trial';
import type { NumberKind } from '@/hooks/use-pay-inputs';
import { getApiErrorMessage } from '@/lib/api-error';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { addMonths, daysInMonth, formatMonth } from '../../data/dates';
import { Banner, Button, ButtonLink, DetailList, DetailRow, EmptyState, Note, TextLink, Tile } from '../../ui/basics';
import { CancelButton, Modal } from '../../ui/dialogs';
import { SelectField, TextField } from '../../ui/fields';
import { Loaded, PageHeader } from '../../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../../ui/table';
import { useParam } from '../../ui/use-param';
import { CompanyCard } from '../month/CompanyPart';
import { NUMBER_LABELS, numberText } from '../month/input-text';
import { lineText, netChangeText } from '../month/line-text';
import { companyToday, people as peopleText, rupees } from '../payroll-format';
import { firstMonths } from '../setup/setup-text';

type Numbers = Partial<Record<NumberKind, string>>;

/** Before the start: one month in the new way beside the present run, person by person. */
export function TrialPage() {
  const setup = usePaySetup();
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Try a month' }]}
        title="Try a month"
        subtitle="This is only a calculation. Nothing is saved."
      />
      <Loaded query={setup}>
        {(data) => (data
          ? <Months firstMonth={data.firstMonth} />
          : <EmptyState icon="file" title="The new payroll is not switched on" body="Once it is switched on for your company, you can try a month here before it starts." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />)}
      </Loaded>
    </>
  );
}

function Months({ firstMonth }: { firstMonth: string | null }) {
  const [today] = useState(companyToday);
  // From the first month on the run itself is a draft to look at.
  const months = firstMonths(today).filter(({ value }) => !firstMonth || value < firstMonth);
  const [asked, setMonth] = useParam('month');
  const lastMonth = addMonths(today.slice(0, 7), -1);
  const month = [asked, lastMonth].find((one) => months.some(({ value }) => value === one)) ?? months.at(-1)?.value;
  if (!month) {
    return <EmptyState icon="file" title="There is no month to try" body={`The new payroll makes the runs from ${formatMonth(firstMonth!)} on. Each run is a draft to look at first.`} action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />;
  }
  return (
    <>
      <SelectField label="Month" value={month} onChange={setMonth} options={months} className="w-full sm:w-[280px]" />
      {/* What is typed belongs to one month. */}
      <TrialOfMonth key={month} month={month} />
    </>
  );
}

type Refused = { response?: { status?: number; data?: { error?: { details?: { field?: unknown } } } } } | null;
/** After these nothing of an earlier answer may stay: somebody is not there any more, as when their pay was hidden, or this person may not see pay any more. */
const endsTrial = (error: unknown): boolean => [400, 403, 404].includes((error as Refused)?.response?.status ?? 0);
/** A number was typed for somebody who is not there any more. The server does not say for whom, and refuses the whole month as long as it gets it. */
const isAboutNumbers = (error: unknown): boolean => endsTrial(error) && (error as Refused)?.response?.data?.error?.details?.field === 'numbers';
const NUMBERS_GONE = 'Somebody for whom you typed a number is not in it any more. All the numbers that you typed were taken out, so type those you need again.';

function TrialOfMonth({ month }: { month: string }) {
  const trial = usePayTrial();
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  /** Kept only on this page. */
  const [typed, setTyped] = useState<Readonly<Record<string, Numbers>>>({});
  /** What the numbers on the page were worked out with. */
  const [used, setUsed] = useState<typeof typed>({});
  const [result, setResult] = useState<Trial | null>(null);

  async function workOut() {
    const numbers = Object.entries(typed).flatMap(([employeeId, of]) =>
      Object.entries(of).map(([kind, number]): TrialNumber => ({ employeeId, kind: kind as NumberKind, number })));
    try {
      setResult(await trial.mutateAsync({ month, numbers }));
      setUsed(typed);
    } catch (error: unknown) {
      // The banner below says it. What was worked out before stays only while nobody has looked at it again.
      if (endsTrial(error)) setResult(null);
      if (isAboutNumbers(error)) setTyped({});
    }
  }
  // It is only in the memory of this page, which nothing else reads again. Somebody's pay can be hidden while another page is in front.
  useEffect(() => {
    if (!result || trial.isPending) return;
    const onReturn = () => { if (document.visibilityState === 'visible') void workOut(); };
    document.addEventListener('visibilitychange', onReturn);
    return () => document.removeEventListener('visibilitychange', onReturn);
  });
  const isOld = result !== null && used !== typed;
  const [compared, open] = [(result?.people ?? []).filter(({ difference }) => difference !== null), (result?.people ?? []).filter(({ now }) => !now)];
  // Only of people who have both: a gap in the data is no change of pay.
  const difference = compared.reduce((all, one) => all + Math.round(Number(one.difference) * 100), 0) / 100;
  return (
    <>
      <div><Button busy={trial.isPending && 'Working it out'} onClick={() => void workOut()}>Work it out</Button></div>
      {trial.isError && <Banner tone="danger" title="The month was not worked out" message={isAboutNumbers(trial.error) ? NUMBERS_GONE : getApiErrorMessage(trial.error, 'Try again.')} />}
      {isOld && <Banner tone="warning" title="You typed something since. Work it out again to see it." />}
      {result && (
        <>
          {result.notes.map((note) => <Banner key={note} tone="info" title={note} />)}
          {!result.hasRun && <Banner tone="info" title="There is no run of this month to compare with." />}
          {!isOwner && <Note icon="lock">Whoever has pay that only the Owner sees is not in this list.</Note>}
          <div className="flex flex-wrap gap-4">
            {result.totals.before && <Tile title="Before" value={rupees(result.totals.before.net)} caption="net pay in the run of before" icon="file" />}
            <Tile title="New" value={rupees(result.totals.now.net)} caption="net pay in the new way" icon="check-circle" tone="violet" />
            {compared.length > 0 && <Tile title="Difference" value={netChangeText(String(difference), '0')} caption={compared.length < result.people.length ? `for ${compared.length} of ${result.people.length} people` : 'for everybody together'} icon="info" />}
          </div>
          {open.length > 0 && <Banner tone="warning" title={`The month could not be worked out for ${peopleText(open.length)}, who ${open.length === 1 ? 'is' : 'are'} missing under "New".`} message="What is open stands under the name." />}
          <CompanyCard paid={result.employer} />
          <PeopleTable month={month} people={result.people} typed={typed} onType={(id, numbers) => setTyped((now) => (JSON.stringify(now[id] ?? {}) === JSON.stringify(numbers) ? now : { ...now, [id]: numbers }))} />
        </>
      )}
    </>
  );
}

/** What is put right with a number of this page. */
const TYPED_HERE = ['HOURS_MISSING', 'INPUT_DOES_NOT_FIT'];

type TableProps = { month: string; people: TrialPerson[]; typed: Readonly<Record<string, Numbers>>; onType: (employeeId: string, numbers: Numbers) => void };

function PeopleTable({ month, people, typed, onType }: TableProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [typingId, setTypingId] = useState<string | null>(null);
  const personOf = (id: string | null) => people.find(({ employee }) => employee.id === id);
  const columns: Column<TrialPerson>[] = [
    {
      key: 'name', header: 'Employee',
      cell: ({ employee, employedDays, takes, said, causes, now }) => (
        <>
          <PersonCell name={employee.name} sub={`${employee.employeeCode}, ${employedDays} of ${daysInMonth(month)} days`} onOpen={now ? () => setOpenId(employee.id) : undefined} />
          {textsOf(typed[employee.id]).map((text) => <span key={text} className="hr-foot mt-1 block text-hr-muted">Typed: {text}</span>)}
          {said.map(({ code, text, link }) => (
            <span key={code + text} className="hr-foot mt-1 block text-hr-warning">
              {text}{' '}
              {/* What is typed here is only on this page, so no link may leave it. */}
              {TYPED_HERE.includes(code) && takes.length > 0
                ? <button type="button" className="hr-sub-strong rounded text-hr-accent hover:underline" onClick={() => setTypingId(employee.id)}>Type it in here</button>
                : <TextLink to={link} target="_blank" rel="noreferrer" aria-label={`Open what is open for ${employee.name} in a new tab`}>Open</TextLink>}
            </span>
          ))}
          {causes.map((cause) => <span key={cause} className="hr-foot mt-1 block text-hr-muted">{cause}</span>)}
        </>
      ),
    },
    { key: 'before', header: 'Before', width: 120, right: true, cell: ({ before }) => rupees(before?.net) },
    { key: 'now', header: 'New', width: 120, right: true, cell: ({ now }) => <span className="font-semibold">{rupees(now?.net)}</span> },
    { key: 'difference', header: 'Difference', width: 130, right: true, cell: ({ now, before }) => (now ? netChangeText(now.net, before?.net) : '—') },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 100, right: true,
      cell: ({ employee, takes }) => takes.length > 0 && <Button look="secondary" size="small" aria-label={`Type in for ${employee.name}`} onClick={() => setTypingId(employee.id)}>Type in</Button>,
    },
  ];
  const pager = usePages(people, columns, month, 25);
  const [opened, typing] = [personOf(openId), personOf(typingId)];
  if (people.length === 0) return <EmptyState icon="people" title={`Nobody works here in ${formatMonth(month)}`} body="Everybody who works here in the month is listed here." />;
  return (
    <>
      <DataTable caption={`${formatMonth(month)} on trial`} columns={columns} rows={pager.rows} rowKey={({ employee }) => employee.id} canOpen={({ now }) => Boolean(now)} onOpen={({ employee }) => setOpenId(employee.id)}>{people.length > 8 && <Pagination pager={pager} />}</DataTable>
      {opened?.now && <LinesDialog person={opened} now={opened.now} month={month} onClose={() => setOpenId(null)} />}
      {typing && <NumbersDialog person={typing} month={month} numbers={typed[typing.employee.id] ?? {}} onSave={(numbers) => { onType(typing.employee.id, numbers); setTypingId(null); }} onClose={() => setTypingId(null)} />}
    </>
  );
}

const textsOf = (numbers: Numbers = {}) => Object.entries(numbers).map(([kind, number]) => numberText(kind as NumberKind, number));

/** The payslip as it would be, line by line. */
function LinesDialog({ person: { employee }, now, month, onClose }: { person: TrialPerson; now: NonNullable<TrialPerson['now']>; month: string; onClose: () => void }) {
  return (
    <Modal title={employee.name} subtitle={`${employee.employeeCode}, ${formatMonth(month)} on trial`} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      <ul className="rounded-hr-control border border-hr-line">
        {now.lines.map(({ name, type, amount, detail }, at) => (
          <li key={at} className="flex items-start gap-3 border-t border-hr-pressed px-4 py-3 first:border-t-0">
            <div className="min-w-0 flex-1">
              <p className="hr-body-medium break-words">{name}</p>
              {detail && <p className="hr-foot wrap-anywhere text-hr-muted">{lineText({ source: 'RULE', reason: null, detail })}</p>}
            </div>
            <span className="hr-body-medium shrink-0">{type === 'DEDUCTION' && Number(amount) > 0 ? `-${rupees(amount)}` : rupees(amount)}</span>
          </li>
        ))}
      </ul>
      <DetailList><DetailRow label="Net pay">{rupees(now.net)}</DetailRow></DetailList>
    </Modal>
  );
}

/** As the server reads a number. Whether it fits the month, the server says beside the person. */
const A_NUMBER = /^\d{1,3}(\.\d{1,2})?$/;

function NumbersDialog({ person: { employee, takes }, month, numbers, onSave, onClose }: { person: TrialPerson; month: string; numbers: Numbers; onSave: (numbers: Numbers) => void; onClose: () => void }) {
  const [values, setValues] = useState(numbers);
  const [errors, setErrors] = useState<Numbers>({});

  function save() {
    const kept = Object.fromEntries(takes.flatMap((kind) => { const number = values[kind]?.trim(); return number ? [[kind, number]] : []; })) as Numbers;
    const wrong = Object.fromEntries(Object.entries(kept).filter(([, number]) => !A_NUMBER.test(number)).map(([kind]) => [kind, 'Type a number such as 2 or 1.5.'])) as Numbers;
    setErrors(wrong);
    if (Object.keys(wrong).length === 0) onSave(kept);
  }
  return (
    <Modal
      title={employee.name}
      subtitle={`${formatMonth(month)}, only for this page`}
      onClose={onClose}
      onSubmit={save}
      footer={<><CancelButton onClick={onClose} /><Button type="submit">Take these numbers</Button></>}
    >
      {takes.map((kind) => (
        <TextField key={kind} label={NUMBER_LABELS[kind]} inputMode="decimal" autoComplete="off" value={values[kind] ?? ''} onChange={(number) => setValues((now) => ({ ...now, [kind]: number }))} error={errors[kind]} />
      ))}
    </Modal>
  );
}
