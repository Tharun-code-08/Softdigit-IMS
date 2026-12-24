import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAttendanceDay, type DayRow } from '@/hooks/use-attendance';
import { useHrShops } from '@/hooks/use-hr-setup';
import type { CsvColumn } from '@/lib/csv';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { addDays, formatDay } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Button, EmptyState, LoadProblem, TextLink, Tile } from '../ui/basics';
import { ActionMenu, RowMenu } from '../ui/dialogs';
import { DateField, FilterChips, TextField } from '../ui/fields';
import type { HrIconName } from '../ui/icons';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { STATUS } from '../ui/status';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { dayIn, timeOn } from './clock';
import { FlagBadges, ResultBadges } from './DayBadges';
import { DayDrawer } from './DayDrawer';
import { endOf, flagsOf, GROUPS, inGroup, resultText, shiftText, type Group } from './day-text';
import { EnterByHandDialog } from './EnterByHandDialog';
import { NotUpToDate } from './NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from './ShopField';
import { useAttendanceExport } from './use-export';

const ICON: Record<Group, HrIconName> = { in: 'check-circle', late: 'clock', out: 'close', later: 'more', off: 'sun', look: 'warning' };
/** In place of a person: they are chosen in the window. */
const CHOOSE = 'choose';

const people = (count: number) => (count === 1 ? 'person' : 'people');
const inText = ({ day }: DayRow) => (day.checkIn ? timeOn(day.date, day.checkIn) : 'None');
function outText({ day }: DayRow) {
  const end = endOf(day);
  if (end) return timeOn(day.date, end);
  return day.state === 'WORKING' || day.state === 'NOT_CHECKED_OUT' ? 'Not yet' : 'None';
}

const EXPORT: CsvColumn<DayRow>[] = [
  { header: 'Employee number', value: (row) => row.employeeCode },
  { header: 'Name', value: (row) => row.name },
  { header: 'Shop', value: (row) => row.shop?.name },
  { header: 'Shift', value: (row) => shiftText(row.day) },
  { header: 'Result', value: (row) => resultText(row.day) },
  { header: 'In', value: ({ day }) => day.checkIn && timeOn(day.date, day.checkIn) },
  { header: 'Out', value: ({ day }) => day.checkOut && timeOn(day.date, day.checkOut) },
  { header: 'Closed automatically at', value: ({ day }) => day.closedAt && timeOn(day.date, day.closedAt) },
  { header: 'Minutes worked', value: (row) => row.day.workedMinutes },
  { header: 'Minutes late', value: (row) => row.day.lateMinutes },
  { header: 'Minutes left early', value: (row) => row.day.earlyMinutes },
  { header: 'Extra minutes', value: (row) => row.day.extraMinutes },
  { header: 'Waiting for HR', value: (row) => (row.waiting ? 'Yes' : 'No') },
  { header: 'Marks', value: (row) => flagsOf(row).filter((flag) => flag !== 'for-hr').map((flag) => STATUS[flag].label).join(', ') },
];

export function AttendancePage() {
  const today = companyToday();
  const navigate = useNavigate();
  const mayOpenPhotos = useAuthStore((s) => hasPermission(s.user, 'attendance:private'));
  const [params, setParams] = useSearchParams();
  const date = dayIn(params.get('date') ?? '', today);
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [show, setShow] = useParam('show');
  const search = params.get('q') ?? '';
  const [open, setOpen] = useParam('open');
  const [hand, setHand] = useParam('hand');
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const shops = useHrShops();
  const attendance = useAttendanceDay({ date, shopId: shopIdOf(shop), live: date === today });
  const file = useAttendanceExport();

  const rows = attendance.data ?? [];
  const group = GROUPS.find(({ value }) => value === show)?.value ?? null;
  const shown = rows.filter((row) => (!group || inGroup(row, group)) && row.name.toLowerCase().includes(search.trim().toLowerCase()));
  const chosen = rows.filter((row) => selected.has(row.employeeId));
  const countOf = (value: Group) => rows.filter((row) => inGroup(row, value)).length;
  const month = `/hr/attendance/month?month=${date.slice(0, 7)}${shop === ALL_SHOPS ? '' : `&shop=${shop}`}`;

  function goTo(day: string) {
    // While a year is typed the box already gives days like 0002-01-01.
    if (!/^20\d\d-/.test(day)) return;
    setSelected(new Set());
    setParams((now) => {
      const next = new URLSearchParams(now);
      next.set('date', dayIn(day, today));
      next.delete('open');
      return next;
    });
  }
  /** Back leads to the page before, not through every letter. */
  const setSearch = (name: string) => setParams((now) => {
    const next = new URLSearchParams(now);
    if (name) next.set('q', name); else next.delete('q');
    return next;
  }, { replace: true });
  /** The address of a group, with the day and the shop that are on. */
  function groupPath(value: Group) {
    const next = new URLSearchParams(params);
    next.set('show', value);
    return `/hr/attendance?${next.toString()}`;
  }
  const save = (list: DayRow[]) => void file.save({ name: `attendance-${date}`, from: date, to: date, shopId: shopIdOf(shop), rows: () => list, columns: EXPORT });
  const toggle = (key: string) => setHidden((now) => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next; });

  const columns: Column<DayRow>[] = [
    { key: 'name', header: 'Name', sortBy: (row) => row.name, cell: (row) => <PersonCell name={row.name} sub={row.designation ?? row.employeeCode} onOpen={() => setOpen(row.employeeId)} /> },
    { key: 'shift', header: 'Shift', width: 170, cell: (row) => <span className="text-hr-muted">{shiftText(row.day)}</span> },
    { key: 'in', header: 'In', width: 90, cell: inText },
    { key: 'out', header: 'Out', width: 90, cell: (row) => <span className="text-hr-muted">{outText(row)}</span> },
    { key: 'status', header: 'Status', width: 170, cell: (row) => <ResultBadges day={row.day} /> },
    { key: 'flag', header: 'To look at', width: 190, cell: (row) => <FlagBadges row={row} /> },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 44,
      cell: (row) => (
        <RowMenu
          name={row.name}
          items={[
            { label: 'Open the day', icon: 'eye', onSelect: () => setOpen(row.employeeId) },
            { label: 'Enter by hand', icon: 'edit', onSelect: () => setHand(row.employeeId) },
            { label: 'Open the month', icon: 'calendar', onSelect: () => navigate(month) },
          ]}
        />
      ),
    },
  ];
  const byHand = rows.find((row) => row.employeeId === hand);
  const pager = usePages(shown, columns, [date, shop, group, search].join(' '));

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Attendance', to: '/hr/attendance' }, { label: 'Daily report' }]}
        title="Attendance"
        subtitle="Who is in, by the check-ins of the phone app and what HR entered. Times are in the company’s time zone."
        actions={<Button look="secondary" icon="edit" onClick={() => setHand(CHOOSE)}>Enter by hand</Button>}
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Stepped what="day" onPrevious={() => goTo(addDays(date, -1))} onNext={date < today ? () => goTo(addDays(date, 1)) : undefined}>
            <DateField label="Date" hideLabel value={date} onChange={goTo} className="w-[220px]" />
          </Stepped>
        </div>
        <ShopField shops={shops} value={shop} onChange={(next) => { setSelected(new Set()); setShop(next); }} />
        <span className="flex gap-5 sm:ml-auto">
          <TextLink to={month}>Month</TextLink>
          {mayOpenPhotos && <TextLink to={`/hr/attendance/selfies?date=${date}`}>Selfie check</TextLink>}
        </span>
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      {!group && !search && rows.length > 0 && (
        <div className="flex flex-wrap gap-4">
          {GROUPS.map(({ value, label }) => {
            const count = countOf(value);
            return <Tile key={value} title={label} value={count} caption={value === 'in' ? `of ${rows.length}` : people(count)} icon={ICON[value]} to={groupPath(value)} />;
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <TextField type="search" label="Search by name" hideLabel leading="search" placeholder="Search by name" value={search} onChange={setSearch} className="w-[240px]" />
        <FilterChips
          label="Show"
          value={group ?? 'all'}
          onChange={(value) => setShow(value === 'all' ? null : value)}
          options={[{ value: 'all', label: 'All', count: attendance.data?.length }, ...GROUPS.map(({ value, label }) => ({ value, label, count: attendance.data && countOf(value) }))]}
        />
        <span className="flex gap-3 sm:ml-auto">
          <ActionMenu
            trigger={<Button look="secondary" size="small" icon="filter">Columns</Button>}
            label="Columns to show"
            items={columns.slice(1, -1).map((column) => ({ label: String(column.header), checked: !hidden.has(column.key), onSelect: () => toggle(column.key) }))}
          />
          <Button look="secondary" size="small" icon="download" disabled={shown.length === 0} busy={file.exporting && 'Exporting'} onClick={() => save(shown)}>Export</Button>
        </span>
      </div>
      {chosen.length > 0 && (
        <div className="flex items-center gap-3 rounded-hr-control bg-hr-accent-subtle px-4 py-2.5">
          <span role="status" className="hr-sub-strong flex-1 text-hr-accent">{chosen.length} selected</span>
          <Button look="secondary" size="small" icon="download" disabled={file.exporting} onClick={() => save(chosen)}>Export selected</Button>
          <Button look="tertiary" size="small" onClick={() => setSelected(new Set())}>Clear</Button>
        </div>
      )}
      <NotUpToDate query={attendance} />
      <Loaded query={attendance}>
        {() => (shown.length > 0 ? (
          <DataTable
            caption={`Attendance on ${formatDay(date)}`}
            columns={columns.filter((column) => !hidden.has(column.key))}
            rows={pager.rows}
            sorting={pager.sorting}
            rowKey={(row) => row.employeeId}
            onOpen={(row) => setOpen(row.employeeId)}
            selection={{ keys: selected, onChange: setSelected, labelOf: (key) => rows.find((row) => row.employeeId === key)?.name ?? key }}
          >
            <Pagination pager={pager} />
          </DataTable>
        ) : search ? (
          <EmptyState
            icon="search"
            title={`Nobody called “${search}”`}
            body="Check the spelling, or clear the search."
            action={<Button look="secondary" size="small" onClick={() => setSearch('')}>Clear the search</Button>}
          />
        ) : rows.length > 0 ? (
          <EmptyState icon="filter" title="Nobody in this group" body="Choose another group, or show everyone." action={<Button look="secondary" size="small" onClick={() => setShow(null)}>Show everyone</Button>} />
        ) : (
          <EmptyState icon="people" title="Nobody works here on this day" body="Choose another day or another shop." />
        ))}
      </Loaded>
      {open && <DayDrawer key={`${open} ${date}`} employeeId={open} date={date} onClose={() => setOpen(null)} />}
      {/* The person is found in the rows, so a link waits for them. */}
      {hand && (hand === CHOOSE || attendance.data) && (
        <EnterByHandDialog
          key={hand}
          person={byHand ? { id: byHand.employeeId, name: byHand.name, employeeCode: byHand.employeeCode } : null}
          date={date}
          today={today}
          onClose={() => setHand(null)}
        />
      )}
    </>
  );
}
