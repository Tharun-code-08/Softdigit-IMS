import { useHr } from '../api/hooks';
import { formatSent, REQUEST_KIND, requestDetails } from '../data/format';
import type { HrRequest, RequestKind } from '../data/types';
import { useMe } from '../me';
import { Button, EmptyState } from '../ui/basics';
import { FilterChips } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { DecideDialog } from './DecideDialog';

const SHOW = { all: 'All', ...REQUEST_KIND } as const;
type Show = 'all' | RequestKind;

export function ApprovalsPage() {
  const { today } = useMe();
  const requests = useHr('requests');
  const [show, setShow] = useParam('show', 'all');
  const [approve, setApprove] = useParam('approve');
  const [reject, setReject] = useParam('reject');
  const filter: Show = show in SHOW ? (show as Show) : 'all';
  const waiting = (requests.data ?? []).filter((request) => request.status === 'waiting');
  const inShow = (row: HrRequest, value: Show) => value === 'all' || row.kind === value;
  const rows = waiting.filter((row) => inShow(row, filter));

  const columns: Column<HrRequest>[] = [
    { key: 'name', header: 'Employee', cell: (row) => <PersonCell name={row.name} /> },
    { key: 'request', header: 'Request', width: 130, cell: (row) => REQUEST_KIND[row.kind] },
    { key: 'details', header: 'Details', width: 320, cell: requestDetails },
    { key: 'sent', header: 'Sent', width: 130, sortBy: (row) => row.sentAt, cell: (row) => <span className="text-hr-muted">{formatSent(row.sentAt, today)}</span> },
    {
      key: 'actions', header: <span className="sr-only">Decide</span>, width: 210,
      cell: (row) => (
        <span className="flex gap-2">
          <Button look="secondary" size="small" aria-label={`Reject ${row.name}, ${requestDetails(row)}`} onClick={() => setReject(row.id)}>Reject</Button>
          <Button size="small" aria-label={`Approve ${row.name}, ${requestDetails(row)}`} onClick={() => setApprove(row.id)}>Approve</Button>
        </span>
      ),
    },
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Approvals' }]}
        title="Approvals"
        subtitle={waiting.length ? 'Requests waiting for you. The same list as the Approvals inbox in the phone app.' : 'Requests waiting for you.'}
      />
      <Loaded query={requests}>
        {() => (waiting.length === 0
          ? <EmptyState icon="check-circle" title="Nothing to decide" body="New requests from your team appear here." />
          : (
            <>
              <FilterChips
                label="Show"
                value={filter}
                onChange={(value) => setShow(value === 'all' ? null : value)}
                options={(Object.keys(SHOW) as Show[]).map((value) => ({ value, label: SHOW[value], count: waiting.filter((row) => inShow(row, value)).length }))}
              />
              {rows.length
                ? <DataTable caption="Requests waiting for you" columns={columns} rows={rows} rowKey={(row) => row.id} />
                : <EmptyState icon="check-circle" title="Nothing of this kind is waiting" body="Choose All to see the other requests." />}
            </>
          ))}
      </Loaded>
      {approve && <DecideDialog id={approve} decision="approved" onClose={() => setApprove(null)} />}
      {reject && <DecideDialog id={reject} decision="rejected" onClose={() => setReject(null)} />}
    </>
  );
}
