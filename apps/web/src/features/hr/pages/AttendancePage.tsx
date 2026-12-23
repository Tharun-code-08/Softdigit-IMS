import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useHr } from '../api/hooks';
import { addDays, addMonths, formatDay } from '../data/dates';
import type { AttendanceRow } from '../data/types';
import { useMe } from '../me';
import { Badge, Button, DetailList, DetailRow, EmptyState, Note, TextLink, Tile } from '../ui/basics';
import { DayLine, SelfieFrame } from '../ui/charts';
import { ActionMenu, Drawer, RowMenu } from '../ui/dialogs';
import { DateField, FilterChips } from '../ui/fields';
import type { HrIconName } from '../ui/icons';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { EnterByHandDialog } from './EnterByHandDialog';
import { exportCsv, FIRST_SHOP, matches, people, SearchBox, ShopField } from './shared';

const SHOW = { all: 'All', present: 'Present', late: 'Late', absent: 'Absent', leave: 'Leave', flagged: 'Flagged' } as const;
type Show = keyof typeof SHOW;
const inShow = (row: AttendanceRow, show: Show) => show === 'all' || (show === 'flagged' ? Boolean(row.flag) : row.status === show);

const TILES: { value: Show; title: string; icon: HrIconName }[] = [
  { value: 'present', title: 'Present', icon: 'check-circle' },
  { value: 'late', title: 'Late', icon: 'clock' },
  { value: 'absent', title: 'Absent', icon: 'close' },
  { value: 'leave', title: 'On leave', icon: 'sun' },
  { value: 'flagged', title: 'Flagged', icon: 'warning' },
];

const shiftText = (row: AttendanceRow) => `${row.shift.name}, ${row.shift.starts} to ${row.shift.ends}`;
const inText = (row: AttendanceRow) => (row.status === 'leave' ? 'On leave' : row.in ?? 'None');
const outText = (row: AttendanceRow, isToday: boolean) => (row.status === 'leave' ? 'All day' : row.out ?? (row.in && isToday ? 'Not yet' : 'None'));

export function AttendancePage() {
  const { today } = useMe();
  const navigate = useNavigate();
  const [date, setDate] = useParam('date', today);
  const [shop, setShop] = useParam('shop', FIRST_SHOP);
  const [show, setShow] = useParam('show', 'all');
  const [search, setSearch] = useParam('q');
  const [open, setOpen] = useParam('open');
  const [hand, setHand] = useParam('hand');
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const attendance = useHr('attendance', date);

  const rows = (attendance.data ?? []).filter((row) => row.shopId === shop);
  const filter: Show = show in SHOW ? (show as Show) : 'all';
  const shown = rows.filter((row) => inShow(row, filter) && matches(row.name, search));
  const countOf = (value: Show) => rows.filter((row) => inShow(row, value)).length;
  const pager = usePages(shown);
  const openRow = rows.find((row) => row.employeeId === open);

  const columns: Column<AttendanceRow>[] = [
    { key: 'name', header: 'Name', sortBy: (row) => row.name, cell: (row) => <PersonCell name={row.name} sub={row.designation} onOpen={() => setOpen(row.employeeId)} /> },
    { key: 'shift', header: 'Shift', width: 170, cell: (row) => <span className="whitespace-nowrap text-hr-muted">{shiftText(row)}</span> },
    { key: 'in', header: 'In', width: 90, cell: inText },
    { key: 'out', header: 'Out', width: 90, cell: (row) => <span className="text-hr-muted">{outText(row, date === today)}</span> },
    { key: 'status', header: 'Status', width: 130, cell: (row) => <Badge status={row.status} /> },
    { key: 'flag', header: 'Flag', width: 170, cell: (row) => (row.flag ? <Badge status={row.flag} /> : <span className="text-hr-muted">None</span>) },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 44,
      cell: (row) => (
        <RowMenu
          name={row.name}
          items={[
            { label: 'Open the day', icon: 'eye', onSelect: () => setOpen(row.employeeId) },
            { label: 'Enter by hand', icon: 'edit', onSelect: () => setHand(row.employeeId) },
            { label: 'Open the month', icon: 'calendar', onSelect: () => navigate(`/hr/attendance/month?month=${date.slice(0, 7)}`) },
          ]}
        />
      ),
    },
  ];
  const visible = columns.filter((column) => !hidden.has(column.key));
  const save = (list: AttendanceRow[]) => exportCsv(`attendance-${date}`, list, [
    { header: 'Employee number', value: (row) => row.employeeId },
    { header: 'Name', value: (row) => row.name },
    { header: 'Shift', value: shiftText },
    { header: 'In', value: (row) => row.in },
    { header: 'Out', value: (row) => row.out },
    { header: 'Status', value: (row) => row.status },
    { header: 'Flag', value: (row) => row.flag },
  ]);
  const toggle = (key: string) => setHidden((now) => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next; });

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Attendance', to: '/hr/attendance' }, { label: 'Daily report' }]}
        title="Attendance"
        subtitle="What the server recorded for each person today. Times are the server’s, in the company’s time zone."
        actions={(
          <>
            <Button look="secondary" icon="edit" onClick={() => setHand('choose')}>Enter by hand</Button>
            <Button icon="lock" onClick={() => navigate(`/hr/attendance/month?month=${addMonths(today.slice(0, 7), -1)}&lock=yes`)}>Lock month</Button>
          </>
        )}
      />
      <div className="flex items-center gap-2">
        <Stepped what="day" onPrevious={() => setDate(addDays(date, -1))} onNext={date < today ? () => setDate(addDays(date, 1)) : undefined}>
          <DateField label="Date" hideLabel value={date} onChange={(value) => setDate(value > today ? today : value)} className="w-[220px]" />
        </Stepped>
        <ShopField value={shop} onChange={setShop} />
        <span className="ml-auto flex gap-5">
          <TextLink to={`/hr/attendance/month?month=${date.slice(0, 7)}`}>Month</TextLink>
          <TextLink to={`/hr/attendance/selfies?date=${date}`}>Selfie check</TextLink>
        </span>
      </div>
      {filter === 'all' && !search && rows.length > 0 && (
        <div className="flex gap-4">
          {TILES.map(({ value, title, icon }) => {
            const count = countOf(value);
            const caption = value === 'present' ? `of ${rows.length}` : value === 'flagged' ? (count === 1 ? 'check-in' : 'check-ins') : people(count);
            return <Tile key={value} title={title} value={count} caption={caption} icon={icon} to={`/hr/attendance?date=${date}&shop=${shop}&show=${value}`} />;
          })}
        </div>
      )}
      <div className="flex items-center gap-3">
        <SearchBox value={search} onChange={setSearch} placeholder="Search by name" className="min-w-[200px] max-w-[300px] flex-1" />
        <FilterChips
          label="Show"
          value={filter}
          onChange={(value) => setShow(value === 'all' ? null : value)}
          options={(Object.keys(SHOW) as Show[]).map((value) => ({ value, label: SHOW[value], count: countOf(value) }))}
        />
        <span className="ml-auto flex gap-3">
          <ActionMenu
            trigger={<Button look="secondary" size="small" icon="filter">Columns</Button>}
            label="Columns to show"
            items={columns.slice(1, -1).map((column) => ({ label: String(column.header), checked: !hidden.has(column.key), onSelect: () => toggle(column.key) }))}
          />
          <Button look="secondary" size="small" icon="download" onClick={() => save(shown)}>Export</Button>
        </span>
      </div>
      {selected.size > 0 && (
        <div className="flex items-center gap-3 rounded-hr-control bg-hr-accent-subtle px-4 py-2.5">
          <span role="status" className="hr-sub-strong flex-1 text-hr-accent">{selected.size} selected</span>
          <Button look="secondary" size="small" icon="download" onClick={() => save(rows.filter((row) => selected.has(row.employeeId)))}>Export selected</Button>
          <Button look="tertiary" size="small" onClick={() => setSelected(new Set())}>Clear</Button>
        </div>
      )}
      <Loaded query={attendance}>
        {() => (shown.length > 0 ? (
          <DataTable
            caption={`Attendance on ${formatDay(date)}`}
            columns={visible}
            rows={pager.rows}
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
            body={`Check the spelling, or clear the search to see all ${rows.length} people.`}
            action={<Button look="secondary" size="small" onClick={() => setSearch(null)}>Clear the search</Button>}
          />
        ) : rows.length > 0 ? (
          <EmptyState icon="filter" title="Nobody in this group" body="Choose another group, or show everyone." action={<Button look="secondary" size="small" onClick={() => setShow(null)}>Show everyone</Button>} />
        ) : (
          <EmptyState icon="calendar" title="Nobody was on the roster" body="It was a holiday or a week off, or nobody works at this shop." />
        ))}
      </Loaded>
      {openRow && !hand && <DayDrawer row={openRow} date={date} onClose={() => setOpen(null)} onEnter={() => setHand(openRow.employeeId)} />}
      {hand && <EnterByHandDialog employeeId={hand === 'choose' ? '' : hand} date={date} onClose={() => setHand(null)} />}
    </>
  );
}

function DayDrawer({ row, date, onClose, onEnter }: { row: AttendanceRow; date: string; onClose: () => void; onEnter: () => void }) {
  const { today, now } = useMe();
  const isToday = date === today;
  const shop = useHr('shops').data?.find((item) => item.id === row.shopId);
  return (
    <Drawer
      title={row.name}
      subtitle={`${formatDay(date)}. ${row.designation}`}
      onClose={onClose}
      footer={<><Button look="secondary" onClick={onClose}>Close</Button><Button icon="edit" onClick={onEnter}>Enter by hand</Button></>}
    >
      <div className="flex gap-2"><Badge status={row.status} />{row.flag && <Badge status={row.flag} />}</div>
      {row.in && (row.out || isToday) && (
        <DayLine start={row.shift.starts} end={row.shift.ends} from={row.in} to={row.out ?? now.slice(11, 16)} toLabel={row.out ? 'Out' : 'Now'} />
      )}
      {row.byHand && (
        <>
          <h3 className="hr-headline">Entered by hand</h3>
          <DetailList><DetailRow label="Entered by">{row.byHand.by}</DetailRow><DetailRow label="Reason">{row.byHand.reason}</DetailRow></DetailList>
        </>
      )}
      <h3 className="hr-headline">Check-in evidence</h3>
      {row.evidence && row.in ? (
        <>
          <div className="flex items-start gap-4">
            <SelfieFrame name={row.name} className="h-[132px] w-[104px] shrink-0" />
            <DetailList className="flex-1">
              {!row.byHand && <DetailRow label="Server time">{row.in}</DetailRow>}
              <DetailRow label="Phone time">{row.evidence.phoneTime}</DetailRow>
              <DetailRow label="Location">{row.evidence.location}</DetailRow>
              <DetailRow label="Accuracy">{row.evidence.accuracy}</DetailRow>
            </DetailList>
          </div>
          <Note icon="lock">Only HR can see the selfie. It is deleted 6 months after the check-in.</Note>
        </>
      ) : <p className="hr-sub text-hr-muted">{row.status === 'leave' ? 'On approved leave, so no check-in is needed.' : 'The app sent no check-in evidence for this day.'}</p>}
      <h3 className="hr-headline">Shift</h3>
      <DetailList>
        <DetailRow label="Shift">{shiftText(row)}</DetailRow>
        <DetailRow label="Shop">{shop?.name ?? 'None'}</DetailRow>
        <DetailRow label="Rule for outside the shop">{shop?.outside === 'refuse' ? 'Refuse' : 'Allow and flag'}</DetailRow>
      </DetailList>
    </Drawer>
  );
}
