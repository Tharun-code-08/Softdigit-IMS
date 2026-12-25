import { useNavigate } from 'react-router-dom';
import { useHr } from '../api/hooks';
import { formatRange } from '../data/dates';
import { formatSent } from '../data/format';
import type { LeaveRequest, RequestStatus } from '../data/types';
import { useMe } from '../me';
import { Badge, Button, EmptyState } from '../ui/basics';
import { RowMenu, type MenuItem } from '../ui/dialogs';
import { FilterChips } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { DecideDialog } from './DecideDialog';
import { exportCsv, LeaveTabs, matches, SearchBox } from './shared';

const SHOW = { all: 'All', waiting: 'Waiting', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' } as const;
type Show = 'all' | RequestStatus;

export function LeaveRequestsPage() {
  const { today } = useMe();
  const navigate = useNavigate();
  const requests = useHr('requests');
  const [search, setSearch] = useParam('q');
  const [show, setShow] = useParam('show', 'all');
  const [approve, setApprove] = useParam('approve');
  const [reject, setReject] = useParam('reject');
  const filter: Show = show in SHOW ? (show as Show) : 'all';
  const all = (requests.data ?? []).filter((request): request is LeaveRequest => request.kind === 'leave');
  const inShow = (row: LeaveRequest, value: Show) => value === 'all' || row.status === value;
  const rows = all.filter((row) => inShow(row, filter) && matches(row.name, search));
  const menu = (row: LeaveRequest): MenuItem[] => [
    ...(row.status === 'waiting' ? [
      { label: 'Approve', icon: 'check' as const, onSelect: () => setApprove(row.id) },
      { label: 'Reject', icon: 'close' as const, danger: true, onSelect: () => setReject(row.id) },
    ] : []),
    { label: 'Open the employee', icon: 'people', onSelect: () => navigate(`/hr/employees?open=${row.employeeId}`) },
  ];
  const columns: Column<LeaveRequest>[] = [
    { key: 'name', header: 'Employee', sortBy: (row) => row.name, cell: (row) => <PersonCell name={row.name} /> },
    { key: 'type', header: 'Type', width: 100, cell: (row) => row.type },
    { key: 'dates', header: 'Dates', width: 150, cell: (row) => formatRange(row.from, row.to) },
    { key: 'days', header: 'Days', width: 60, cell: (row) => row.days },
    { key: 'status', header: 'Status', width: 130, cell: (row) => <Badge status={row.status} /> },
    { key: 'decided', header: 'Decided by', width: 190, cell: (row) => <span className="text-hr-muted">{row.decidedBy ?? 'None'}</span> },
    { key: 'sent', header: 'Sent', width: 120, cell: (row) => <span className="text-hr-muted">{formatSent(row.sentAt, today)}</span> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, width: 44, cell: (row) => <RowMenu name={`${row.name}, ${formatRange(row.from, row.to)}`} items={menu(row)} /> },
  ];
  const pager = usePages(rows, columns, `${filter} ${search}`);
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave and permission', to: '/hr/leave/requests' }, { label: 'Leave requests' }]}
        title="Leave requests"
        subtitle="Days are counted by the server from the roster, week offs and holidays."
        actions={(
          <Button
            look="secondary"
            icon="download"
            onClick={() => exportCsv('leave-requests', rows, [
              { header: 'Request', value: (row) => row.id }, { header: 'Employee', value: (row) => row.name }, { header: 'Type', value: (row) => row.type },
              { header: 'From', value: (row) => row.from }, { header: 'To', value: (row) => row.to }, { header: 'Days', value: (row) => row.days },
              { header: 'Status', value: (row) => row.status }, { header: 'Decided by', value: (row) => row.decidedBy },
            ])}
          >
            Export
          </Button>
        )}
      />
      <LeaveTabs />
      <div className="flex items-center gap-3">
        <SearchBox value={search} onChange={setSearch} placeholder="Search by name" className="w-[300px]" />
        <FilterChips
          label="Show"
          value={filter}
          onChange={(value) => setShow(value === 'all' ? null : value)}
          options={(Object.keys(SHOW) as Show[]).map((value) => ({ value, label: SHOW[value], count: all.filter((row) => inShow(row, value)).length }))}
        />
      </div>
      <Loaded query={requests}>
        {() => (rows.length
          ? <DataTable caption="Leave requests" columns={columns} rows={pager.rows} sorting={pager.sorting} rowKey={(row) => row.id}><Pagination pager={pager} /></DataTable>
          : <EmptyState icon="sun" title="No leave requests here" body="Choose another group, or clear the search." action={<Button look="secondary" size="small" onClick={() => navigate('/hr/leave/requests')}>Show all</Button>} />)}
      </Loaded>
      {approve && <DecideDialog id={approve} decision="approved" onClose={() => setApprove(null)} />}
      {reject && <DecideDialog id={reject} decision="rejected" onClose={() => setReject(null)} />}
    </>
  );
}
