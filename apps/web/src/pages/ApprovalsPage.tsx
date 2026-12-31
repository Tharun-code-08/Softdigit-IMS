import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ApprovalBoard, ApprovalCalendar } from '@/components/approvals/ApprovalViews';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { ApprovalActivity } from '@/components/approvals/ApprovalActivity';
import { DataTablePagination } from '@/components/shared/data-table-pagination';
import { Input } from '@/components/ui/input';
import { useAuthStore } from '@/store/authStore';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { getApiErrorMessage } from '@/lib/api-error';
import { ReassignSection } from '@/components/approvals/ReassignSection';
import { StockCountSection, useCountDecision } from '@/components/approvals/StockCountSection';
import { CheckCircle2, Clock, ExternalLink, ShieldCheck, XCircle } from '@/components/ui/icons';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, KpiCard, EmptyState, LoadingSkeleton } from '@/components/shared';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import {
  useApproval,
  useApprovals,
  useApprovalStats,
  useApproveApproval,
  useRejectApproval,
  approvalDeepLink,
  type ApprovalBox,
  type ApprovalRequest,
  type ApprovalStatus,
} from '@/hooks/use-approvals';

const TABS: { key: ApprovalStatus; label: string }[] = [
  { key: 'PENDING', label: 'Pending' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
];

const BOXES: { key: ApprovalBox; label: string }[] = [
  { key: 'mine', label: 'Waiting for me' },
  { key: 'sent', label: 'Sent by me' },
  { key: 'all', label: 'All' },
];

const TYPES = ['GOODS_RECEIPT', 'PURCHASE_ORDER', 'INVENTORY_ADJUSTMENT', 'MATERIAL_REQUEST', 'JOURNAL_ENTRY', 'PAYMENT_ENTRY', 'RFQ', 'SALES_QUOTATION', 'WAREHOUSE_TRANSFER', 'INVOICE_DUNNING', 'CRM_DEAL', 'CRM_AUTOMATION'];

const TYPE_NAMES: Record<string, string> = { INVENTORY_ADJUSTMENT: 'Stock count', CRM_DEAL: 'Sales deal', CRM_AUTOMATION: 'Automation' };
const typeLabel = (type: string) => TYPE_NAMES[type] ?? formatType(type);

function formatAmount(amount?: number | null): string {
  if (amount == null) return '—';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
}

/** The document number, linked to its page (apps plan S12); the row itself still opens the approval. */
function ApprovalNumber({ approval }: { approval: ApprovalRequest }) {
  const to = approvalDeepLink(approval);
  if (!to || !approval.documentNumber) return <>{approval.documentNumber ?? '—'}</>;
  return (
    <Link to={to} className="text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
      {approval.documentNumber}
    </Link>
  );
}

function formatType(type: string): string {
  return (type || '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function ApprovalsPage() {
  const navigate = useNavigate();
  const [viewParams, setViewParams] = useSearchParams();
  const view = ['board', 'calendar'].includes(viewParams.get('view') ?? '') ? viewParams.get('view')! : 'list';
  const user = useAuthStore(state => state.user);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [search, setSearch] = useState('');
  const [box, setBox] = useState<ApprovalBox>('mine');
  const [type, setType] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [decisionIntent, setDecisionIntent] = useState<ApprovalStatus | null>(null);
  const [tab, setTab] = useState<ApprovalStatus>('PENDING');
  const term = useDebouncedValue(search.trim(), 300);
  const { data: feed, isLoading, isError, error, refetch } = useApprovals({ box, status: view === 'list' ? tab : undefined, approvalType: type || undefined, search: term || undefined, requiredFrom: dateFrom || undefined, page, limit });
  const { data: stats } = useApprovalStats(box);
  // A new search starts at the first page.
  useEffect(() => setPage(1), [term]);
  const approve = useApproveApproval();
  const reject = useRejectApproval();

  const [active, setActive] = useState<ApprovalRequest | null>(null);
  const [decisionComment, setDecisionComment] = useState('');

  // /approvals/:id (the link in approval notifications) opens that approval.
  const { id: linkedId } = useParams<{ id: string }>();
  const { data: linked, isError: linkedMissing } = useApproval(linkedId);
  useEffect(() => {
    if (linked) setActive(linked);
  }, [linked]);
  useEffect(() => {
    if (linkedMissing) toast.error('That approval could not be found, or you cannot see it.');
  }, [linkedMissing]);
  const closeDetail = () => {
    setActive(null);
    if (linkedId) navigate('/approvals', { replace: true });
  };

  const rows = feed?.data ?? [];
  const isCount = active?.approvalType === 'INVENTORY_ADJUSTMENT';
  const isAssignee = active?.status === 'PENDING' && active.assignedTo === user?.id;
  const countDecision = useCountDecision(isCount ? active?.referenceId : undefined);
  const canReassign = active?.status === 'PENDING' && (active.assignedTo === user?.id || active.requestedBy === user?.id || ['OWNER', 'ADMIN'].includes(String(user?.role)));
  const deepLink = useMemo(() => (active ? approvalDeepLink(active) : null), [active]);

  function openDetail(a: ApprovalRequest) {
    setDecisionIntent(null);
    setActive(a);
    setDecisionComment('');
  }

  async function handleApprove() {
    if (!active) return;
    try {
      await approve.mutateAsync({ id: active.id, comment: decisionComment.trim() || undefined, ...(isCount ? { lineReasons: countDecision.reasons } : {}) });
      toast.success(`Approved ${active.documentNumber ?? formatType(active.approvalType)}`);
      closeDetail();
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not approve. Please try again.'));
    }
  }

  async function handleReject() {
    if (!active) return;
    const reason = decisionComment.trim();
    if (!reason) {
      toast.error('A rejection reason is required.');
      return;
    }
    try {
      await reject.mutateAsync({ id: active.id, rejectionReason: reason });
      toast.success(`Rejected ${active.documentNumber ?? formatType(active.approvalType)}`);
      closeDetail();
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not reject. Please try again.'));
    }
  }

  return (
    <AppLayout active="Approvals">
      <PageHeader title="Approvals" description="Review documents, follow due dates and keep decisions connected to their records.">
        <div className="erp-view-switch" aria-label="Approval view">{['list', 'board', 'calendar'].map(mode => <button key={mode} type="button" aria-pressed={view === mode} onClick={() => { setViewParams({ view:mode }); setPage(1); }}>{mode}</button>)}</div>
      </PageHeader>

      <div className="erp-approval-summary mb-4 grid grid-cols-3 gap-2 sm:gap-3">
        <KpiCard label="Pending" value={stats?.pending ?? '—'} accent="bg-amber-500" icon={<Clock className="h-5 w-5" />} />
        <KpiCard label="Approved" value={stats?.approved ?? '—'} accent="bg-emerald-500" icon={<CheckCircle2 className="h-5 w-5" />} />
        <KpiCard label="Rejected" value={stats?.rejected ?? '—'} accent="bg-red-500" icon={<XCircle className="h-5 w-5" />} />
      </div>

      <div className="mb-3 flex gap-1 overflow-x-auto max-md:*:flex-1" role="group" aria-label="Whose requests">
        {BOXES.map((b) => (
          <Button key={b.key} type="button" size="sm" variant={box === b.key ? 'default' : 'outline'} aria-pressed={box === b.key} onClick={() => { setBox(b.key); setPage(1); }}>{b.label}</Button>
        ))}
      </div>
      <div className="erp-record-filterbar m-filters max-md:border-0 max-md:py-0"><Input aria-label="Search approvals" className="m-wide" placeholder="Search by number or description…" value={search} onChange={event => setSearch(event.target.value)} /><select aria-label="Document type" className="min-h-9 rounded-md border border-border bg-card px-2 text-sm" value={type} onChange={event => { setType(event.target.value); setPage(1); }}><option value="">All types</option>{TYPES.map(t => <option key={t} value={t}>{typeLabel(t)}</option>)}</select><label className="max-md:flex-col max-md:items-start! max-md:gap-1!">Due from <input type="date" className="max-md:w-full" value={dateFrom} onChange={event => { setDateFrom(event.target.value); setPage(1); }} /></label>{(search || type || dateFrom) && <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setType(''); setDateFrom(''); setPage(1); }}>Clear filters</Button>}</div>
      {view === 'list' && <div className="mb-3 flex gap-1 rounded-xl border border-border bg-card p-1 dark:border-slate-800 dark:bg-slate-900 sm:w-fit">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={tab === t.key}
            onClick={() => { setTab(t.key); setPage(1); }}
            className={
              'rounded-lg px-4 py-1.5 text-sm font-medium transition-colors max-md:min-h-10 max-md:flex-1 ' +
              (tab === t.key
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-muted dark:text-muted-foreground dark:hover:bg-slate-800')
            }
          >
            {t.label}
          </button>
        ))}
      </div>}
      {isError && <div className="auth-notice" role="alert">{getApiErrorMessage(error, 'Approvals could not be loaded.')} <Button variant="link" onClick={() => refetch()}>Retry</Button></div>}
      {!isError && view !== 'list' && (isLoading ? <LoadingSkeleton /> : view === 'board' ? <ApprovalBoard rows={rows} onSelect={openDetail} onDecision={(row, target) => { openDetail(row); setDecisionIntent(target); }} /> : <ApprovalCalendar rows={rows} onSelect={openDetail} />)}
      {!isError && view === 'list' && <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6">
              <LoadingSkeleton />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title={`No ${tab.toLowerCase()} approvals`}
              description={
                term || type || dateFrom
                  ? 'No request matches these filters.'
                  : tab === 'PENDING' && box === 'mine'
                  ? "You're all caught up — nothing is waiting on you."
                  : `There are no ${tab.toLowerCase()} approval requests yet.`
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Document</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>{box === 'sent' ? 'Approver' : 'Requested by'}</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Amount</TableHead>
                  <TableHead className="hidden sm:table-cell">Required by</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden text-right sm:table-cell">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((a) => (
                  <TableRow key={a.id} onOpen={() => openDetail(a)}>
                    <TableCell className="font-medium"><ApprovalNumber approval={a} /></TableCell>
                    <TableCell>{typeLabel(a.approvalType)}</TableCell>
                    <TableCell>{(box === 'sent' ? a.approver?.name : a.requester?.name) ?? '—'}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">{formatAmount(a.amount)}</TableCell>
                    <TableCell className="hidden sm:table-cell">{formatDate(a.requiredAt)}</TableCell>
                    <TableCell><StatusBadge status={a.status} /></TableCell>
                    <TableCell className="hidden text-right sm:table-cell">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          openDetail(a);
                        }}
                      >
                        {a.status === 'PENDING' && a.assignedTo === user?.id ? 'Review' : 'View'}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>}
      {!isError && !isLoading && (feed?.total ?? 0) > 0 && <>{view !== 'list' && <p className="erp-view-note">The board and calendar show the requests on this page.</p>}<DataTablePagination page={page} totalPages={Math.max(1, Math.ceil((feed?.total ?? 0) / limit))} total={feed?.total ?? 0} limit={limit} onPageChange={setPage} onLimitChange={value => { setLimit(value); setPage(1); }} /></>}

      <Sheet open={Boolean(active)} onOpenChange={(open) => !open && closeDetail()}>
        <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{active?.documentNumber ?? 'Approval request'}</SheetTitle>
            <SheetDescription>{active && typeLabel(active.approvalType)}</SheetDescription>
          </SheetHeader>

          {active && (
            <div className="flex flex-1 flex-col gap-4 overflow-y-auto py-4">
              <dl className="space-y-3 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Status</dt>
                  <dd><StatusBadge status={active.status} /></dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Amount</dt>
                  <dd className="font-medium tabular-nums">{formatAmount(active.amount)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Required by</dt>
                  <dd>{formatDate(active.requiredAt)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Requested</dt>
                  <dd>{formatDate(active.createdAt)}</dd>
                </div>
                {active.description && (
                  <div>
                    <dt className="mb-1 text-muted-foreground">Description</dt>
                    <dd className="rounded-lg bg-muted p-3 text-foreground">{active.description}</dd>
                  </div>
                )}
                {active.status === 'REJECTED' && active.rejectionReason && (
                  <div>
                    <dt className="mb-1 text-muted-foreground">Rejection reason</dt>
                    <dd className="rounded-lg bg-red-50 dark:bg-red-500/10 p-3 text-red-700 dark:text-red-300 dark:bg-red-950/40 dark:text-red-300">
                      {active.rejectionReason}
                    </dd>
                  </div>
                )}
              </dl>

              {isCount && <StockCountSection key={active.referenceId} decision={countDecision} canDecide={Boolean(isAssignee)} />}

              {deepLink && !isCount && (
                <Button variant="outline" className="w-full" onClick={() => navigate(deepLink)}>
                  <ExternalLink className="mr-2 h-4 w-4" />
                  View document
                </Button>
              )}

              {active.status === 'PENDING' && !isAssignee && <p className="text-sm text-muted-foreground">Waiting for {active.approver?.name ?? 'the approver'}.</p>}
              {canReassign && <ReassignSection key={`reassign-${active.id}`} approval={active} onDone={closeDetail} />}
              {isAssignee && (
                <div className="mt-auto space-y-3 border-t border-border pt-4 dark:border-slate-800">
                  {isCount && countDecision.missing > 0 && <p className="text-xs text-muted-foreground">{countDecision.missing} differing line{countDecision.missing === 1 ? ' needs' : 's need'} a reason before you can approve.</p>}
                  {decisionIntent && <p className="auth-notice">Review this request, then {decisionIntent === 'APPROVED' ? 'approve it' : 'give a reason and reject it'} to finish the move.</p>}
                  <Textarea
                    aria-label="Decision comment"
                    placeholder={isCount ? 'Add a comment (required to send back)…' : 'Add a comment (required to reject)…'}
                    value={decisionComment}
                    onChange={(e) => setDecisionComment(e.target.value)}
                    rows={3}
                  />
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      className="flex-1 border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
                      onClick={handleReject}
                      disabled={reject.isPending}
                    >
                      <XCircle className="mr-2 h-4 w-4" />
                      {isCount ? 'Send back' : 'Reject'}
                    </Button>
                    <Button className="flex-1" onClick={handleApprove} disabled={approve.isPending || (isCount && (!countDecision.query.data || countDecision.missing > 0))}>
                      <CheckCircle2 className="mr-2 h-4 w-4" />
                      {isCount ? 'Approve and post' : 'Approve'}
                    </Button>
                  </div>
                </div>
              )}
              <ApprovalActivity key={active.id} record={active} />
              {active.approvalType === 'MATERIAL_REQUEST' && active.referenceId ? (
                <CommentsPanel kind="material-requests" recordId={active.referenceId} hideApproval />
              ) : null}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </AppLayout>
  );
}
