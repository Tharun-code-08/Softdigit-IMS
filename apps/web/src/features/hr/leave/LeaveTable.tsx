import type { LeaveRow, LeaveStatus, useLeaveRequests } from '@/hooks/use-leave-requests';
import { Badge, Button, LoadProblem } from '../ui/basics';
import type { StatusName } from '../ui/status';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { deciderText, periodText, takenText } from './leave-text';

export const LEAVE_STATUS: Record<LeaveStatus, StatusName> = { WAITING: 'waiting', APPROVED: 'approved', REJECTED: 'rejected', CANCELLED: 'cancelled' };

type LeaveTableProps = {
  list: ReturnType<typeof useLeaveRequests>;
  rows: LeaveRow[];
  /** On the page of one person nobody needs the name. */
  ofOnePerson?: boolean;
  onOpen: (id: string) => void;
};

/** Leave, the newest first. */
export function LeaveTable({ list, rows, ofOnePerson, onOpen }: LeaveTableProps) {
  const columns: Column<LeaveRow>[] = [
    ...(ofOnePerson ? [] : [{ key: 'person', header: 'Employee', cell: (row: LeaveRow) => <PersonCell name={row.name} sub={`${row.employeeCode}, ${row.shop?.name ?? 'no shop'}`} onOpen={() => onOpen(row.id)} /> }]),
    {
      key: 'dates', header: 'Dates', width: 210,
      cell: (row) => (ofOnePerson ? <button type="button" onClick={() => onOpen(row.id)} className="hr-sub-strong block rounded text-left hover:underline">{periodText(row)}</button> : periodText(row)),
    },
    { key: 'type', header: 'Type', width: 130, cell: ({ type }) => type.name },
    { key: 'days', header: 'Days', width: 140, cell: (row) => (row.status === 'CANCELLED' ? '—' : takenText(row)) },
    { key: 'status', header: 'Status', width: 110, cell: ({ status }) => <Badge status={LEAVE_STATUS[status]} /> },
    { key: 'by', header: 'By', ...(!ofOnePerson && { width: 170 }), cell: ({ by, waitingFor }) => <span className="text-hr-muted">{waitingFor ? `Waits for ${deciderText(waitingFor)}` : by ?? 'A former user'}</span> },
  ];
  return (
    <DataTable caption="Leave" columns={columns} rows={rows} rowKey={({ id }) => id} onOpen={({ id }) => onOpen(id)}>
      {list.isFetchNextPageError ? (
        <LoadProblem what="rest of the list" error={list.error} onRetry={() => void list.fetchNextPage()} />
      ) : list.hasNextPage && (
        <div className="flex justify-center">
          <Button look="secondary" size="small" busy={list.isFetchingNextPage && 'Loading'} onClick={() => void list.fetchNextPage()}>Show more leave</Button>
        </div>
      )}
    </DataTable>
  );
}
