import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { planLabel } from '@/lib/enterprise-api';
import { lifecycleApi, type LifecycleHistory } from '@/lib/lifecycle-api';

const ACTION_LABEL: Record<string, string> = {
  platform_tenant_suspend: 'Suspended',
  platform_tenant_reactivate: 'Reactivated',
  platform_tenant_plan_change: 'Plan changed',
  platform_tenant_trial_extend: 'Trial extended',
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** What an admin action changed, in one line: "plan Growth (Plus) → Starter (Pro), cycle yearly → monthly". */
function summary(a: LifecycleHistory['actions'][number]): string {
  const before = a.oldValues ?? {};
  const after = a.newValues ?? {};
  const fields: [string, string][] = [
    ['subscriptionPlan', 'plan'],
    ['billingCycle', 'cycle'],
    ['subscriptionStatus', 'status'],
    ['trialEndsAt', 'trial ends'],
    ['subscriptionEndsAt', 'paid until'],
    ['complimentary', 'complimentary'],
  ];
  const fmt = (v: unknown, k?: string) => (k === 'subscriptionPlan' && typeof v === 'string' ? planLabel(v) : v === null || v === undefined ? '—' : typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v).toLocaleDateString() : String(v).toLowerCase());
  return fields
    .filter(([k]) => k in after && fmt(before[k], k) !== fmt(after[k], k))
    .map(([k, label]) => `${label} ${fmt(before[k], k)} → ${fmt(after[k], k)}`)
    .join(', ');
}

type Entry = { at: string; kind: 'action' | 'note' | 'milestone'; title: string; detail?: string; by?: string | null };

/** Lifecycle history (admin actions, milestones) and admins-only notes. Notes are never shown to the tenant. */
export function TenantLifecyclePage() {
  const { companyId = '' } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState('');
  const history = useQuery({ queryKey: ['tenant', companyId, 'lifecycle'], queryFn: () => lifecycleApi.history(companyId) });
  const add = useMutation({
    mutationFn: (text: string) => lifecycleApi.addNote(companyId, text),
    onSuccess: async () => {
      setBody('');
      toast.show('Note added.', 'success');
      await queryClient.invalidateQueries({ queryKey: ['tenant', companyId, 'lifecycle'] });
    },
  });

  const entries: Entry[] = history.data
    ? [
        ...history.data.actions.map((a) => ({
          at: a.createdAt,
          kind: 'action' as const,
          title: ACTION_LABEL[a.platformAction] ?? a.platformAction,
          detail: [summary(a), a.reason ? `Reason: ${a.reason}` : '', a.outcome && a.outcome !== 'success' ? `Outcome: ${a.outcome}` : ''].filter(Boolean).join(' · '),
          by: a.adminName,
        })),
        ...history.data.notes.map((n) => ({ at: n.createdAt, kind: 'note' as const, title: 'Note', detail: n.body, by: n.authorName })),
        ...history.data.milestones.map((m) => ({ at: m.at, kind: 'milestone' as const, title: m.label })),
      ].sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime())
    : [];

  return (
    <section className="space-y-5">
      <PageHeader level={2} title="Lifecycle & notes" description="Suspensions, plan and trial changes made by SoftDigit, workspace milestones, and notes." />
      <form
        className="space-y-2 rounded-md border border-slate-200 bg-white p-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (body.trim() && !add.isPending) add.mutate(body.trim());
        }}
      >
        <label className="block text-sm">
          <span className="font-medium text-slate-900">Add a note</span>{' '}
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">Admins only, never shown to the tenant</span>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={3} className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5" />
        </label>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500">{body.length} / 2,000</span>
          <button type="submit" disabled={!body.trim() || add.isPending} className={buttonClass('primary', 'sm')}>
            {add.isPending ? 'Saving…' : 'Add note'}
          </button>
        </div>
        {add.error && (
          <p role="alert" className="text-sm text-red-700">
            {errorMessage(add.error)}
          </p>
        )}
      </form>

      {history.isError ? (
        <InlineError error={history.error} onRetry={() => history.refetch()} />
      ) : history.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : entries.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing yet.</p>
      ) : (
        <ol className="space-y-3" aria-label="Lifecycle history">
          {entries.map((e, i) => (
            <li key={`${e.kind}-${e.at}-${i}`} className={`rounded-md border p-3 text-sm ${e.kind === 'note' ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium text-slate-900">{e.title}</span>
                <time dateTime={e.at} className="text-xs text-slate-500">
                  {when(e.at)}
                  {e.by && ` · ${e.by}`}
                </time>
              </div>
              {e.detail && <p className="mt-1 whitespace-pre-wrap text-slate-700">{e.detail}</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
