import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge, type StatusTone } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { accountDeletionsApi, type AccountDeletion, type AccountDeletionStatus } from '@/lib/account-deletions-api';
import { errorMessage } from '@/lib/api';
import { formatDateTime, formatDay } from '@/lib/format';

const STATUS: Record<AccountDeletionStatus, { label: string; tone: StatusTone }> = {
  PENDING: { label: 'Waiting', tone: 'warning' },
  COMPLETED: { label: 'Deleted', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  CANCELLED: { label: 'Cancelled by them', tone: 'neutral' },
};

const who = (row: AccountDeletion) => row.person?.email ?? row.person?.name ?? 'Erased account';

type Choice = { row: AccountDeletion; decision: 'complete' | 'reject' };

/** The reason dialog for one decision. Deleting is typed out, because nothing brings it back. */
function DecideDialog({ choice: { row, decision }, onClose }: { choice: Choice; onClose: () => void }) {
  const [localError, setLocalError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const erase = decision === 'complete';
  // Asked on the website, a workspace stays open until this decision. One asked for in the app closed with the request.
  const closesNow = row.scope === 'WORKSPACE' && row.source === 'WEB' ? row.workspaces.filter((w) => !w.closed).map((w) => w.name).join(', ') : '';
  const save = useMutation({
    mutationFn: (reason: string) => accountDeletionsApi.decide(row.id, decision, reason),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account-deletions'] });
      toast.show(erase ? 'The account is deleted' : 'The request is rejected', 'success');
      onClose();
    },
  });

  return (
    <ConfirmDialog
      title={erase ? `Delete the account of ${who(row)}?` : `Reject the request of ${who(row)}?`}
      confirmLabel={erase ? 'Delete account' : 'Reject'}
      tone={erase ? 'danger' : 'default'}
      requireText={erase ? 'DELETE' : undefined}
      reason={{ required: true, maxLength: 500, label: 'Reason', placeholder: erase ? 'For example: asked for, nothing owed' : 'Sent to the person' }}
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
      {erase ? (
        <>
          <p>Their sign-in and personal details are erased. This cannot be undone. Business and GST records stay.</p>
          {closesNow ? (
            <p className="mt-2 font-medium text-red-700">
              Still open: {closesNow}. Confirming closes it now, signs everyone out and erases the logins of people who work only there. If another owner has joined since the request, it stays open.
            </p>
          ) : (
            row.scope === 'WORKSPACE' && <p className="mt-2">The logins of people who work only in the closed workspace are erased too.</p>
          )}
        </>
      ) : (
        <p>
          Nothing is deleted. The person is emailed your reason.
          {row.workspaces.some((w) => w.closed) ? ' A closed workspace stays closed until you reactivate it on its page.' : ''}
        </p>
      )}
    </ConfirmDialog>
  );
}

/** Who asked for their account to be deleted, by when, and what closes with it. */
export function AccountDeletionsPage() {
  const [choice, setChoice] = useState<Choice | null>(null);
  const query = useQuery({ queryKey: ['account-deletions'], queryFn: () => accountDeletionsApi.list() });

  const columns: Column<AccountDeletion>[] = [
    {
      key: 'person',
      header: 'Person',
      cell: (r) =>
        r.person ? (
          <>
            <div className="font-medium text-slate-900">{r.person.name}</div>
            <div className="break-all text-xs text-slate-500">{r.person.email ?? 'No email address'}</div>
          </>
        ) : (
          <span className="text-slate-500">Erased account</span>
        ),
    },
    {
      key: 'scope',
      header: 'What closes',
      cell: (r) => (
        <>
          <div>{r.scope === 'WORKSPACE' ? 'Workspace and login' : 'Login only'}</div>
          {r.workspaces.map((w) => (
            <Link key={w.id} to={`/tenants/${w.id}`} className="block text-xs text-slate-600 underline-offset-2 hover:underline">
              {w.name} ({w.code}){w.closed ? ' · closed' : ''}
            </Link>
          ))}
        </>
      ),
    },
    {
      key: 'requested',
      header: 'Asked',
      className: 'whitespace-nowrap text-slate-600',
      cell: (r) => (
        <>
          <div>{formatDateTime(r.requestedAt)}</div>
          <div className="text-xs text-slate-500">{r.source === 'APP' ? 'In the app' : 'On the website'}</div>
        </>
      ),
    },
    {
      key: 'due',
      header: 'Due',
      className: 'whitespace-nowrap',
      cell: (r) => (r.status === 'PENDING' ? <span className={r.overdue ? 'font-medium text-red-700' : 'text-slate-600'}>{formatDay(r.dueAt)}</span> : <span className="text-slate-400">—</span>),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (r) => (
        <>
          <StatusBadge status={r.status} tone={STATUS[r.status].tone} label={STATUS[r.status].label} />
          {r.handledBy && <div className="mt-1 break-all text-xs text-slate-500">{r.handledBy}</div>}
        </>
      ),
    },
    {
      key: 'actions',
      header: 'Decision',
      cell: (r) =>
        r.status === 'PENDING' ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass('danger', 'sm')} onClick={() => setChoice({ row: r, decision: 'complete' })} aria-label={`Delete ${who(r)}`}>
              Delete
            </button>
            <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setChoice({ row: r, decision: 'reject' })} aria-label={`Reject ${who(r)}`}>
              Reject
            </button>
          </div>
        ) : null,
    },
  ];

  return (
    <section className="space-y-5">
      <PageHeader
        title="Account deletions"
        description="Handle each request by its due date. Deleting erases sign-ins and personal details and cannot be undone; business and GST records stay, and erasing those after the legal time is done by hand."
      />
      {query.data && <p className="text-sm text-slate-600">{query.data.pending === 0 ? 'Nothing is waiting for you.' : `${query.data.pending} waiting for you.`}</p>}
      <DataTable
        caption="Account deletion requests, waiting ones first"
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
