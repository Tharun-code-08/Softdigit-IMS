import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge, type StatusTone } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { numberRequestsApi, type NumberPerson, type NumberRequest, type NumberRequestStatus } from '@/lib/number-requests-api';

const STATUS: Record<NumberRequestStatus, { label: string; tone: StatusTone }> = {
  PENDING: { label: 'Waiting', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
};
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function Person({ person }: { person: NumberPerson }) {
  return (
    <>
      <div className="font-medium text-slate-900">{person.name}</div>
      <div className="break-all text-xs text-slate-500">{person.email}</div>
      <div className="text-xs text-slate-500">{person.workspaces.join(', ') || 'No workspace'}</div>
    </>
  );
}

type Choice = { row: NumberRequest; decision: 'approve' | 'reject' };

/** The reason dialog for one decision. */
function DecideDialog({ choice: { row, decision }, onClose }: { choice: Choice; onClose: () => void }) {
  const [localError, setLocalError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const approve = decision === 'approve';
  const save = useMutation({
    mutationFn: (reason: string) => numberRequestsApi.decide(row.id, decision, reason),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['number-requests'] });
      toast.show(approve ? `Approved ${row.phone} for ${row.requester.email}` : `Rejected ${row.phone} for ${row.requester.email}`, 'success');
      onClose();
    },
  });

  return (
    <ConfirmDialog
      title={approve ? `Let ${row.requester.name} use ${row.phone} too?` : `Refuse ${row.phone} for ${row.requester.name}?`}
      confirmLabel={approve ? 'Approve' : 'Reject'}
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: approve ? 'For example: same owner, second shop business' : 'For example: could not confirm the owner' }}
      busy={save.isPending}
      error={localError ?? (save.error ? errorMessage(save.error) : null)}
      onConfirm={(reason) => {
        if (reason.length < 3) {
          setLocalError('Give a reason of at least 3 characters.');
          return;
        }
        setLocalError(null);
        save.mutate(reason);
      }}
      onCancel={onClose}
    >
      <p>
        {approve
          ? `${row.requester.email} can then add the number and get sign-in codes on it. Signing in by number still opens the account that has it now.`
          : `${row.requester.email} will be told to use a different number.`}
      </p>
    </ConfirmDialog>
  );
}

/** Who wants to use a number another account already has, and the yes or no for each. */
export function NumberRequestsPage() {
  const [choice, setChoice] = useState<Choice | null>(null);
  const query = useQuery({ queryKey: ['number-requests'], queryFn: () => numberRequestsApi.list() });

  const columns: Column<NumberRequest>[] = [
    { key: 'phone', header: 'Number', className: 'whitespace-nowrap', cell: (r) => r.phone },
    { key: 'requester', header: 'Asks to use it', cell: (r) => <Person person={r.requester} /> },
    {
      key: 'holders',
      header: 'Has it now',
      cell: (r) => (r.holders.length ? r.holders.map((h) => <Person key={h.id} person={h} />) : <span className="text-slate-500">Nobody now</span>),
    },
    { key: 'created', header: 'Asked', className: 'whitespace-nowrap text-slate-600', cell: (r) => when(r.createdAt) },
    {
      key: 'status',
      header: 'Status',
      cell: (r) => (
        <>
          <StatusBadge status={r.status} tone={STATUS[r.status].tone} label={STATUS[r.status].label} />
          {r.decidedBy && <div className="mt-1 break-all text-xs text-slate-500">{r.decidedBy}</div>}
        </>
      ),
    },
    {
      key: 'actions',
      header: 'Decision',
      cell: (r) =>
        r.inUse ? (
          <span className="text-xs text-slate-500">{r.holders.length ? 'In use on both' : 'In use'}</span>
        ) : (
          <div className="flex flex-wrap gap-2">
            {r.status !== 'APPROVED' && (
              <button type="button" className={buttonClass('primary', 'sm')} onClick={() => setChoice({ row: r, decision: 'approve' })} aria-label={`Approve ${r.requester.email}`}>
                Approve
              </button>
            )}
            {r.status !== 'REJECTED' && (
              <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setChoice({ row: r, decision: 'reject' })} aria-label={`Reject ${r.requester.email}`}>
                Reject
              </button>
            )}
          </div>
        ),
    },
  ];

  return (
    <section className="space-y-5">
      <PageHeader
        title="Number requests"
        description="A mobile number belongs to one account. A second account can use it only after you approve it here, and never a third."
      />
      {query.data && <p className="text-sm text-slate-600">{query.data.pending === 0 ? 'Nothing is waiting for you.' : `${query.data.pending} waiting for you.`}</p>}
      <DataTable
        caption="Number requests, waiting ones first"
        columns={columns}
        rows={query.data?.items}
        rowKey={(r) => r.id}
        loading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        empty="No one has asked yet."
      />
      {choice && <DecideDialog choice={choice} onClose={() => setChoice(null)} />}
    </section>
  );
}
