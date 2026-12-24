import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useHolidays, type Holiday } from '@/hooks/use-hr-setup';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDay } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Button, EmptyState, Note } from '../ui/basics';
import { RowMenu } from '../ui/dialogs';
import { SelectField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { appliesTo, HOLIDAY_KIND, paidHolidaysText } from './holiday-text';
import { HolidayDialog, RemoveHolidayDialog } from './HolidayDialogs';
import { RosterTabs } from './RosterTabs';

export function HolidaysPage() {
  const thisYear = Number(companyToday().slice(0, 4));
  const years = [thisYear - 1, thisYear, thisYear + 1];
  const canChange = useAuthStore((s) => hasPermission(s.user, 'employee:write'));
  const [params, setParams] = useSearchParams();
  const year = years.find((one) => String(one) === params.get('year')) ?? thisYear;
  const edit = params.get('edit');
  const [removing, setRemoving] = useState<Holiday | null>(null);
  const holidays = useHolidays(year);

  // Year and window change in one step: two changes of the address after each other would lose the first.
  const show = (next: { year: string; edit?: string }) => setParams(next);
  const open = (id: string) => show({ year: String(year), edit: id });

  const columns: Column<Holiday>[] = [
    { key: 'date', header: 'Date', width: 150, sortBy: (row) => row.date, cell: (row) => formatDay(row.date) },
    { key: 'name', header: 'Holiday', cell: (row) => row.name },
    { key: 'kind', header: 'Kind', width: 100, cell: (row) => HOLIDAY_KIND[row.kind] },
    { key: 'shops', header: 'Applies to', width: 200, cell: (row) => <span className="text-hr-muted">{appliesTo(row)}</span> },
    ...(canChange ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 44,
      cell: (row: Holiday) => <RowMenu name={row.name} items={[{ label: 'Edit', icon: 'edit', onSelect: () => open(row.id) }, { label: 'Remove', icon: 'close', danger: true, onSelect: () => setRemoving(row) }]} />,
    }] : []),
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Shifts and roster', to: '/hr/roster' }, { label: 'Holidays' }]}
        title="Holidays"
        subtitle="A holiday is not counted as leave and needs no check-in."
        actions={canChange && <Button icon="plus" onClick={() => open('new')}>Add holiday</Button>}
      />
      <RosterTabs />
      <SelectField label="Year" hideLabel value={String(year)} onChange={(next) => show({ year: next })} options={years.map((n) => ({ value: String(n), label: String(n) }))} className="w-[140px]" />
      <Loaded query={holidays}>
        {(data) => {
          const holiday = data.holidays.find((row) => row.id === edit);
          return (
            <>
              {data.holidays.length
                ? <DataTable caption={`Holidays in ${year}`} columns={columns} rows={data.holidays} rowKey={(row) => row.id} />
                : <EmptyState icon="star" title={`No holidays in ${year} yet`} body={canChange ? 'Add them before the year starts, so leave is counted correctly.' : 'They are listed here once somebody adds one.'} />}
              <Note icon="info">{paidHolidaysText(data)}</Note>
              {canChange && (holiday || edit === 'new') && (
                <HolidayDialog key={edit} holiday={holiday} year={year} shops={data.shops} onClose={() => show({ year: String(year) })} onSaved={(date) => show({ year: date.slice(0, 4) })} />
              )}
            </>
          );
        }}
      </Loaded>
      {removing && <RemoveHolidayDialog holiday={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}
