import { useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useAcceptCovers, useCovers, type AcceptedPerson, type CoverPerson, type Covers, type CoversAccepted, type OpenCover } from '@/hooks/use-employee-pay';
import { usePaySetup, type PaySetup } from '@/hooks/use-pay-setup';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatMonth } from '../data/dates';
import { useIsOwnerOrHr, useOwnRecord } from '../door/use-hr-can';
import { salaryTabPath } from '../employees/form-link';
import { people as countedPeople, rupees } from '../payroll/payroll-format';
import { PayrollTabs } from '../payroll/PayrollTabs';
import { useAskedMonth } from '../payroll/use-asked-month';
import { saveProblem } from '../roster/save-problem';
import { Banner, Button, ButtonLink, EmptyState, TextLink } from '../ui/basics';
import { Confirm, focusCard } from '../ui/dialogs';
import { FilterChips, SelectField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { capital, ESI_NOT_TOLD, esiText, halfYearText, openText, pfText } from './salary-text';

/** Who is in PF and in ESI, for the whole company, and about whom HR has to decide, also about professional tax. */
export function CoversPage() {
  const setup = usePaySetup();
  // Professional tax is for every company, but only the Owner and HR are told of it.
  const isOwnerOrHr = useIsOwnerOrHr();
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'PF, ESI and tax' }]} title="PF, ESI and tax" subtitle="Who is in PF and in ESI, and whose professional tax has to be decided." />
      <PayrollTabs />
      <Loaded query={setup}>
        {(data) => {
          if (!data) return <EmptyState icon="file" title="The new payroll is not switched on" body="Once it is switched on for your company, you see here who is in PF and in ESI." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />;
          if (!data.pfRegistered && !data.esiRegistered && !isOwnerOrHr) return <EmptyState icon="file" title="Not registered for PF or ESI" body="Once the company is registered, you see here who is in. Enter it on Pay setup." action={<ButtonLink to="/hr/payroll/setup">Open Pay setup</ButtonLink>} />;
          return <List setup={data} />;
        }}
      </Loaded>
    </>
  );
}

function List({ setup }: { setup: PaySetup }) {
  const { firstMonth, month: suggested } = setup;
  const { months, asked, setMonth } = useAskedMonth(firstMonth);
  const [show, setShow] = useParam('show');
  // Everybody else is told of no proposal, so for them there is nothing to filter.
  const isOwnerOrHr = useIsOwnerOrHr();
  const onlyOpen = isOwnerOrHr && show === 'open';
  const query = useCovers({ month: asked, onlyOpen });
  const proposed = (query.data?.people ?? []).filter((person) => person.mayDecide && (person.pf?.open?.cover || person.esi?.open?.cover || typeof person.tax?.amount === 'number'));
  const [accepting, setAccepting] = useState<CoverPerson[] | null>(null);
  const [notSaved, setNotSaved] = useState<NotSaved | null>(null);
  return (
    <section tabIndex={-1} aria-label="PF, ESI and tax" className="flex flex-col gap-5 outline-none">
      {!firstMonth && <SelectField label="From which month" helper={isOwnerOrHr ? 'The first month of the new payroll. You decide for it, and it holds from then on.' : 'PF is shown for this month.'} value={query.data?.month ?? (asked || suggested)} onChange={setMonth} options={months} className="w-full max-w-[420px]" />}
      {isOwnerOrHr && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <FilterChips label="Who is shown" value={onlyOpen ? 'open' : 'all'} onChange={(next) => setShow(next === 'open' ? next : null)} options={[{ value: 'open', label: 'To decide', count: query.data?.open }, { value: 'all', label: 'Everybody' }]} />
          {proposed.length > 0 && <Button size="small" onClick={(event) => { focusCard(event.currentTarget); setAccepting(proposed); }}>Accept the proposals for {countedPeople(proposed.length)}</Button>}
        </div>
      )}
      {notSaved && <NotSavedNote {...notSaved} />}
      <Loaded query={query}>
        {(covers) => {
          if (covers.people.length) return <PeopleTable key={`${asked} ${onlyOpen}`} covers={covers} setup={setup} asked={asked} />;
          if (onlyOpen) return <EmptyState icon="check-circle" title="Everything is decided" body="Nobody waits for a decision about PF, ESI or professional tax." />;
          return <EmptyState icon="people" title="Nobody to show" body={`Nobody works here from ${formatMonth(covers.month)} on.`} />;
        }}
      </Loaded>
      {accepting && <AcceptDialog people={accepting} month={asked} onDone={setNotSaved} onClose={() => setAccepting(null)} />}
    </section>
  );
}

function PeopleTable({ covers: { people, tellsEsi }, setup, asked }: { covers: Covers; setup: PaySetup; asked: string }) {
  const navigate = useNavigate();
  const isOwn = useOwnRecord();
  // Proposals are told to the same people as ESI: for them there is nothing to decide without one.
  const undecided = (open: unknown) => (tellsEsi && !open ? 'Nothing to decide' : 'Not decided yet');
  const cell = (person: CoverPerson, now: string | null, open: OpenCover<unknown> | null, title: string) => (
    <>
      <span className="block">{now ? capital(now) : undecided(open)}</span>
      {open && (
        <span className="mt-1 block">
          <span className="block font-semibold">{title}</span>
          <span className="hr-foot block text-hr-muted">{open.why}</span>
          {!open.cover && person.mayDecide && <TextLink to={salaryTabPath(person.employee.id, asked)} aria-label={`Decide about ${person.employee.name}`}>Decide</TextLink>}
        </span>
      )}
    </>
  );
  const taxCell = ({ tax, employee, mayDecide }: CoverPerson) => (!tax ? 'Nothing to decide' : (
    <>
      <span className="block font-semibold">{halfYearText(tax.halfYear)}{!tax.asksOwner && `: ${tax.amount === null ? 'please decide' : rupees(tax.amount)}`}</span>
      <span className="hr-foot block text-hr-muted">{tax.why}{tax.notBefore && ` Moved to ${formatMonth(tax.notBefore)}.`}</span>
      {tax.amount === null && !tax.asksOwner && mayDecide && <TextLink to={tax.link ?? salaryTabPath(employee.id, asked)} aria-label={`Decide about the professional tax of ${employee.name}`}>Decide</TextLink>}
    </>
  ));
  const columns: Column<CoverPerson>[] = [
    {
      key: 'name', header: 'Name',
      cell: ({ employee, mayDecide, pf, esi, tax }) => (
        <>
          <PersonCell name={employee.name} sub={employee.employeeCode} to={salaryTabPath(employee.id, asked)} />
          {!mayDecide && isOwn(employee) && (pf?.open || esi?.open || tax) && <span className="hr-foot mt-1 block text-hr-muted">Only the Owner decides this.</span>}
        </>
      ),
    },
    { key: 'pay', header: 'A full month', width: 150, cell: ({ pay, wages, hours }) => (pay === null ? '—' : <>{rupees(pay)}{hours !== null && <span className="hr-foot block text-hr-muted">for {hours} hours</span>}{wages !== null && <span className="hr-foot block text-hr-muted">{rupees(wages)} counts</span>}</>) },
    ...(setup.pfRegistered ? [{ key: 'pf', header: 'PF', cell: (person: CoverPerson) => person.pf && cell(person, person.pf.now && pfText({ cover: person.pf.now }), person.pf.open, person.pf.open ? openText(person.pf.open, pfText) : '') }] : []),
    ...(setup.esiRegistered ? [{ key: 'esi', header: 'ESI', cell: (person: CoverPerson) => (!tellsEsi ? <span className="text-hr-muted">{ESI_NOT_TOLD}</span> : person.esi && cell(person, person.esi.now && esiText({ cover: person.esi.now, until: person.esi.until }), person.esi.open, person.esi.open ? openText(person.esi.open, esiText) : '')) }] : []),
    // For everybody but the Owner and HR it is always null, and an older server leaves it out.
    ...(tellsEsi && people.some(({ tax }) => tax !== undefined) ? [{ key: 'tax', header: 'Professional tax', cell: taxCell }] : []),
  ];
  const { rows, sorting, ...pager } = usePages(people, columns, '', 25);
  return (
    <DataTable caption="PF, ESI and professional tax of each person" columns={columns} rows={rows} sorting={sorting} rowKey={({ employee }) => employee.id} onOpen={({ employee }) => navigate(salaryTabPath(employee.id, asked))}>
      <Pagination pager={pager} />
    </DataTable>
  );
}

/** `month`: the one that the list is about, or ''. */
const acceptedOf = ({ employee, version, pf, esi, tax }: CoverPerson, month: string): AcceptedPerson => ({
  employeeId: employee.id, version,
  pf: pf?.open?.cover ? { month: pf.open.month, cover: pf.open.cover } : null,
  esi: esi?.open?.cover ? { month: esi.open.month, cover: esi.open.cover, until: esi.open.until } : null,
  ...(typeof tax?.amount === 'number' && { tax: { halfYear: tax.halfYear, amount: tax.amount, ...(month && { month }) } }),
});

/** "PF: 45 in, 3 out." Nothing without a proposal. */
function inAndOut(scheme: string, proposals: ({ cover: string } | null)[]): string {
  const covers = proposals.flatMap((proposal) => proposal?.cover ?? []);
  const out = covers.filter((cover) => cover === 'OUT').length;
  return covers.length ? `${scheme}: ${covers.length - out} in, ${out} out. ` : '';
}

type NotSaved = { left: { name: string; text: string }[]; failure: string };

/** The proposals are those that were shown when the button was pressed. The list behind can change meanwhile. */
function AcceptDialog({ people, month, onDone, onClose }: { people: CoverPerson[]; month: string; onDone: (result: NotSaved | null) => void; onClose: () => void }) {
  const accept = useAcceptCovers();
  const [problem, setProblem] = useState('');
  const accepted = people.map((person) => acceptedOf(person, month));
  const taxes = accepted.filter(({ tax }) => tax).length;
  const nameOf = (id: string) => people.find(({ employee }) => employee.id === id)?.employee.name ?? '';

  function finish({ saved, left, failure }: CoversAccepted & { failure?: unknown }) {
    if (saved) showActionSuccess({ message: `Accepted for ${countedPeople(saved)}` });
    const reason = failure === undefined ? '' : getApiErrorMessage(failure, 'Check the connection, then try again.');
    onDone(left.length || reason ? { left: left.map(({ employeeId, text }) => ({ name: nameOf(employeeId), text })), failure: reason } : null);
    onClose();
  }
  async function submit() {
    setProblem('');
    try {
      finish(await accept.mutateAsync(accepted));
    } catch (err: unknown) {
      setProblem(saveProblem(err, []).window);
    }
  }
  return (
    <Confirm title={`Accept the proposals for ${countedPeople(people.length)}?`} confirmLabel="Accept" busyLabel="Accepting" busy={accept.isPending} onClose={onClose} onConfirm={() => void submit()}>
      <p className="hr-body">{inAndOut('PF', accepted.map(({ pf }) => pf))}{inAndOut('ESI', accepted.map(({ esi }) => esi))}{taxes > 0 && `Professional tax: ${countedPeople(taxes)}.`}</p>
      <p className="hr-body">You can still change each of them on the tab Salary of the person.</p>
      {problem && <Banner tone="danger" title={problem} />}
    </Confirm>
  );
}

function NotSavedNote({ left, failure }: NotSaved) {
  return (
    <Banner
      tone="danger"
      title={failure ? 'Not everybody was saved' : `Not saved for ${countedPeople(left.length)}`}
      message={(
        <>
          {failure && <span className="block">{failure} The list shows who is still open.</span>}
          {left.map(({ name, text }) => <span key={name + text} className="block break-words">{name}: {text}</span>)}
        </>
      )}
    />
  );
}
