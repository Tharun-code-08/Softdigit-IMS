import { useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useOpeningTotals, type OpeningTotals, type PersonTotals } from '@/hooks/use-opening-totals';
import { usePaySetup, type PaySetup } from '@/hooks/use-pay-setup';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatMonth } from '../../data/dates';
import { salaryTabPath } from '../../employees/form-link';
import { Button, ButtonLink, EmptyState } from '../../ui/basics';
import { focusCard } from '../../ui/dialogs';
import { FilterChips, SelectField } from '../../ui/fields';
import { Loaded, PageHeader } from '../../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../../ui/table';
import { useParam } from '../../ui/use-param';
import { PayrollTabs } from '../PayrollTabs';
import { useAskedMonth } from '../use-asked-month';
import { openingPath, shownAmount } from './totals-form';
import { TotalsDialog } from './TotalsDialog';

const NOT_THERE = <EmptyState icon="file" title="The new payroll is not switched on" body="Once it is switched on for your company, you enter here what each person was paid before it." action={<ButtonLink to="/hr/payroll">Open payroll</ButtonLink>} />;

/** What each person was paid in the tax year before the first month of the new payroll. */
export function OpeningTotalsPage() {
  const setup = usePaySetup();
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Payroll', to: '/hr/payroll' }, { label: 'Opening totals' }]} title="Opening totals" subtitle="What each person was paid before the first month of the new payroll. The taxes of the year are worked out with it." />
      <PayrollTabs />
      <Loaded query={setup}>
        {(data) => (data
          ? <List setup={data} />
          : NOT_THERE)}
      </Loaded>
    </>
  );
}

type Open = Pick<OpeningTotals, 'firstMonth' | 'columns'> & { person: PersonTotals };

function List({ setup: { firstMonth, month: suggested } }: { setup: PaySetup }) {
  const mayChange = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const { months, asked, setMonth } = useAskedMonth(firstMonth);
  const [show, setShow] = useParam('show');
  const onlyMissing = show === 'missing';
  const query = useOpeningTotals({ firstMonth: asked, onlyMissing });
  // Here and not in the table: a refusal loads the list again, and then the person can be gone from it before the window has said so.
  const [open, setOpen] = useState<Open | null>(null);
  const about = query.data?.columns.find(({ field }) => field === 'pay')?.about;
  return (
    <section tabIndex={-1} aria-label="Opening totals" className="flex flex-col gap-5 outline-none">
      {!firstMonth && <SelectField label="First month" helper="The first month of the new payroll. The totals go up to the day before." value={query.data?.firstMonth ?? (asked || suggested)} onChange={setMonth} options={months} className="w-full max-w-[420px]" />}
      {about && <p className="hr-sub text-hr-muted">{about} Also those that were paid by the payroll here.</p>}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <FilterChips label="Who is shown" value={onlyMissing ? 'missing' : 'all'} onChange={(next) => setShow(next === 'missing' ? next : null)} options={[{ value: 'missing', label: 'None yet', count: query.data?.missing }, { value: 'all', label: 'Everybody' }]} />
        {mayChange && <ButtonLink look="secondary" size="small" icon="download" to={openingPath(asked, false, '/import')}>Import from Excel</ButtonLink>}
      </div>
      <Loaded query={query}>
        {(totals) => {
          if (!totals) return NOT_THERE;
          if (totals.people.length) return <TotalsTable key={`${asked} ${onlyMissing}`} totals={totals} mayChange={mayChange} onOpen={(person) => setOpen({ person, firstMonth: totals.firstMonth, columns: totals.columns })} />;
          if (!onlyMissing) return <EmptyState icon="people" title="Nobody to show" body={`Nobody who works here in ${formatMonth(totals.firstMonth)} did before.`} />;
          // For whoever does not see everybody, no page says that all is done.
          return totals.tellsAll
            ? <EmptyState icon="check-circle" title="Everybody has opening totals" body={`Nobody is missing for ${formatMonth(totals.firstMonth)}.`} />
            : <EmptyState icon="people" title="Nobody else is missing here" body="The Owner sees whether everybody has them." />;
        }}
      </Loaded>
      {open && <TotalsDialog {...open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function TotalsTable({ totals, mayChange, onOpen }: { totals: OpeningTotals; mayChange: boolean; onOpen: (person: PersonTotals) => void }) {
  const navigate = useNavigate();
  const columns: Column<PersonTotals>[] = [
    { key: 'name', header: 'Name', width: 200, cell: ({ employee }) => <PersonCell name={employee.name} sub={employee.employeeCode} to={salaryTabPath(employee.id, '')} /> },
    ...totals.columns.map(({ field, name }, at): Column<PersonTotals> => ({
      key: field, header: name, width: 170,
      cell: ({ totals: of }) => {
        if (!of) return at === 0 ? <span className="font-semibold">None yet</span> : null;
        const amount = of[field];
        return <span className={amount === null ? 'text-hr-muted' : 'tabular-nums'}>{shownAmount(field, amount)}</span>;
      },
    })),
    ...(mayChange ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 130, right: true,
      cell: (person: PersonTotals) => {
        const { employee, mayChange: mayChangeThis, totals: of } = person;
        if (!mayChangeThis) return <span className="hr-foot text-hr-muted">The Owner enters this.</span>;
        return (
          <Button look="tertiary" size="small" aria-label={`${of ? 'Change' : 'Type in'} the totals of ${employee.name}`} onClick={(event) => { focusCard(event.currentTarget); onOpen(person); }}>{of ? 'Change' : 'Type them in'}</Button>
        );
      },
    }] : []),
  ];
  const { rows, sorting, ...pager } = usePages(totals.people, columns, '', 25);
  return (
    <DataTable caption="Opening totals of each person" columns={columns} rows={rows} sorting={sorting} rowKey={({ employee }) => employee.id} onOpen={({ employee }) => navigate(salaryTabPath(employee.id, ''))}><Pagination pager={pager} /></DataTable>
  );
}
