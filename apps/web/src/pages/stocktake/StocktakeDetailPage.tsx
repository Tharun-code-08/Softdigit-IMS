import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { PageHeader } from '@/components/shared/page-header';
import { QueryState } from '@/components/shared/query-state';
import { CountStatusBadge } from '@/components/stocktake/CountBadges';
import { CountingPanel } from '@/components/stocktake/CountingPanel';
import { ReviewPanel } from '@/components/stocktake/ReviewPanel';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCountAction, useStocktake } from '@/hooks/use-stocktakes';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasAnyPermission, hasPermission } from '@/lib/permissions';
import { countName, isCountable, TYPE_LABEL, type CountClash, type CountDetail } from '@/lib/stocktake';
import { useAuthStore } from '@/store/authStore';

const MANAGERS = ['OWNER', 'ADMIN', 'INVENTORY_MANAGER'];

export function StocktakeDetailPage() {
  const { id = '' } = useParams();
  const query = useStocktake(id);
  return (
    <AppLayout>
      <div className="mx-auto max-w-4xl space-y-4">
        <QueryState query={query} what="this stock count">{(count) => <Count key={count.id} count={count} />}</QueryState>
      </div>
    </AppLayout>
  );
}

function Count({ count }: { count: CountDetail }) {
  const user = useAuthStore((s) => s.user);
  const action = useCountAction(count.id);
  const [cancelling, setCancelling] = useState(false);
  const [why, setWhy] = useState('');
  // Deciding and posting change stock, so they need shop:write; counting alone does not.
  const canWrite = hasPermission(user, 'shop:write');
  const canCount = hasAnyPermission(user, 'shop:write', 'stock_count:write');
  const isApprover = count.approvalAssigneeId === user?.id;
  const manager = MANAGERS.includes(String(user?.role));
  const onIt = [count.startedById, count.approvalAssigneeId, ...(count.assignedCounterIds ?? [])].includes(user?.id ?? '');
  const canCancel = canCount && !['POSTED', 'CANCELLED'].includes(count.status) && (manager || onIt);
  const name = (personId: string | null | undefined) => count.people.find((p) => p.id === personId)?.name;
  const counters = (count.assignedCounterIds?.length ? count.assignedCounterIds : [count.startedById]).map(name).filter(Boolean).join(', ');

  return (
    <>
      <PageHeader title={countName(count)} description={`${count.sessionNumber} · ${TYPE_LABEL[count.countType] ?? count.countType} · ${count.shop?.shopName ?? ''}`} className="m-head-scroll">
        <CountStatusBadge status={count.status} />
        <Button variant="outline" size="sm" asChild>
          <Link to="/stocktakes">All counts</Link>
        </Button>
        {!isCountable(count.status) ? (
          <Button variant="outline" size="sm" asChild>
            <Link to={`/stocktakes/${count.id}/report`}>Report</Link>
          </Button>
        ) : null}
        {canCancel ? <Button variant="ghost" size="sm" onClick={() => { setWhy(''); setCancelling(true); }}>Cancel count</Button> : null}
      </PageHeader>
      <p className="text-xs text-muted-foreground">
        Counted by {counters || '—'} · Approver {name(count.approvalAssigneeId) ?? '—'}
        {count.scheduledDate ? ` · Scheduled ${new Date(count.scheduledDate).toLocaleDateString()}` : ''}
        {count.remarks ? ` · ${count.remarks}` : ''}
      </p>
      {count.status === 'CANCELLED' && count.cancelReason ? <p className="text-sm text-muted-foreground">Cancelled: {count.cancelReason}</p> : null}

      {count.status === 'DRAFT' ? (
        <Draft count={count} canStart={canCount && !isApprover} manager={manager} />
      ) : isCountable(count.status) ? (
        canCount && !isApprover ? (
          <CountingPanel count={count} />
        ) : (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground" role="status">
            {count.items.filter((l) => l.countedAt).length} of {count.items.length} lines counted so far. {isApprover ? 'You approve this count, so you cannot count it.' : 'Counting needs stock permission.'}
          </p>
        )
      ) : (
        <ReviewPanel count={count} canDecide={canWrite && isApprover && count.status === 'PENDING_APPROVAL'} canPost={canWrite} />
      )}

      <CommentsPanel kind="stocktakes" recordId={count.id} />

      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={`Cancel ${count.sessionNumber}?`}
        description={
          <div className="space-y-2">
            <p>Stock is not changed and its products can be counted again.</p>
            <Input aria-label="Why it is cancelled" placeholder="Why?" value={why} onChange={(e) => setWhy(e.target.value)} />
          </div>
        }
        confirmLabel="Cancel the count"
        cancelLabel="Keep it"
        variant="destructive"
        loading={action.isPending}
        onConfirm={() => {
          if (!why.trim()) return void toast.error('Say why the count is cancelled');
          action.mutate(
            { action: 'cancel', body: { reason: why.trim() } },
            { onSuccess: () => toast.success('Count cancelled'), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not cancel the count')), onSettled: () => setCancelling(false) },
          );
        }}
      />
    </>
  );
}

function Draft({ count, canStart, manager }: { count: CountDetail; canStart: boolean; manager: boolean }) {
  const action = useCountAction(count.id);
  const [confirming, setConfirming] = useState(false);
  const clashes = count.clashes;
  const movable = clashes.filter((c) => !c.counted);

  const start = (excludeClashes: boolean) =>
    action.mutate(
      { action: 'start', body: excludeClashes ? { excludeClashes: true } : {} },
      {
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not start counting')),
        onSettled: () => setConfirming(false),
      },
    );

  return (
    <div className="space-y-3">
      <p className="text-sm">{count.items.length} product{count.items.length === 1 ? '' : 's'} to count.</p>
      {clashes.length ? <Clashes clashes={clashes} /> : null}
      <div className="flex flex-col gap-2 max-md:[&>button]:w-full sm:flex-row sm:justify-end">
        {manager && movable.length ? (
          <Button
            variant="outline"
            disabled={action.isPending}
            onClick={() => action.mutate({ action: 'take-over', body: { productIds: movable.map((c) => c.productId) } }, { onSuccess: () => toast.success('Moved into this count'), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not move the products')) })}
          >
            Move {movable.length} uncounted into this count
          </Button>
        ) : null}
        {canStart ? (
          <Button disabled={action.isPending} onClick={() => (clashes.length ? setConfirming(true) : start(false))}>Start counting</Button>
        ) : (
          <p className="text-sm text-muted-foreground">Waiting for the counter to start.</p>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Leave out ${clashes.length} product${clashes.length === 1 ? '' : 's'}?`}
        description="They are being counted in another count. This count starts without them."
        confirmLabel="Start without them"
        loading={action.isPending}
        onConfirm={() => start(true)}
      />
    </div>
  );
}

function Clashes({ clashes }: { clashes: CountClash[] }) {
  return (
    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/10" data-testid="clashes">
      <p className="font-medium">{clashes.length} product{clashes.length === 1 ? ' is' : 's are'} already being counted</p>
      <ul className="space-y-1">
        {clashes.slice(0, 20).map((c) => (
          <li key={c.productId} className="break-words">
            {c.description} ({c.productCode}) in{' '}
            <Link className="font-medium underline" to={`/stocktakes/${c.sessionId}`}>{c.sessionNumber}</Link>
            {c.counted ? ', already counted there' : ''}
          </li>
        ))}
      </ul>
      {clashes.length > 20 ? <p>and {clashes.length - 20} more.</p> : null}
    </div>
  );
}

export default StocktakeDetailPage;
