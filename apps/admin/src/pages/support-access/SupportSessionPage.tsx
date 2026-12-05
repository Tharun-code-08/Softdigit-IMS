import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { EndSupportDialog } from '@/components/SupportAccessDialogs';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { isOpenSupportSession, supportAccessApi, when } from '@/lib/users-api';
import { webAppUrl } from '@/lib/web-app';
import { SupportStatus } from './SupportAccessPage';

/** One support session: why, who approved it, its window, and every read recorded during it. */
export function SupportSessionPage() {
  const { id = '' } = useParams();
  const [ending, setEnding] = useState(false);
  const detail = useQuery({ queryKey: ['support-sessions', 'detail', id], queryFn: () => supportAccessApi.detail(id), refetchInterval: 30_000 });

  if (detail.isPending)
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading support session">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (detail.isError) return <InlineError error={detail.error} onRetry={() => detail.refetch()} />;
  const { session: s, actions } = detail.data;
  const open = isOpenSupportSession(s);
  const activateAt = webAppUrl('/settings/support-access');

  return (
    <section className="space-y-6">
      <div>
        <Link to="/support-access" className="text-sm text-slate-600 hover:underline">
          ← Support access
        </Link>
      </div>
      <PageHeader
        title={`Support access to ${s.companyName}`}
        description={s.purpose}
        actions={
          open ? (
            <button type="button" className={buttonClass('danger', 'sm')} onClick={() => setEnding(true)}>
              End now…
            </button>
          ) : null
        }
      />
      <SupportStatus status={s.status} />
      {s.status === 'APPROVED' && s.mine && (
        <p role="status" className="rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
          Approved. Open it in the SoftDigit web app under Settings, Support access, and choose Activate. While it is active, the web app shows a banner on every page.{' '}
          {activateAt && (
            <a href={activateAt} target="_blank" rel="noreferrer" className="font-medium underline">
              Open the web app
            </a>
          )}
        </p>
      )}
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        {[
          ['Tenant', `${s.companyName} (${s.companyCode})`],
          ['Requested by', s.mine ? 'You' : s.operatorName],
          ['Scope', (s.grantedPermissions ?? s.requestedPermissions).join(', ') + ' (read only)'],
          ['Requested', when(s.createdAt)],
          ['Window', `${when(s.startsAt)} to ${when(s.expiresAt)}`],
          ['Approved', s.approvedAt ? `${when(s.approvedAt)}${s.approvedByName ? ` by ${s.approvedByName}` : ''}` : '—'],
          ['First used', when(s.activatedAt)],
          ...(s.revokedAt ? [['Ended', `${when(s.revokedAt)}${s.revokedByName ? ` by ${s.revokedByName}` : ''}${s.revocationReason ? `: ${s.revocationReason}` : ''}`]] : []),
          ...(s.rejectedAt ? [['Rejected', `${when(s.rejectedAt)}${s.rejectionReason ? `: ${s.rejectionReason}` : ''}`]] : []),
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-slate-500">{label}</dt>
            <dd className="text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="text-sm">
        <div className="text-slate-500">Justification given to the tenant</div>
        <p className="whitespace-pre-wrap text-slate-900">{s.justification}</p>
      </div>

      <section className="space-y-2">
        <h2 className="text-base font-semibold text-slate-900">Reads recorded ({s.actionCount})</h2>
        {actions.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing was read during this session.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Reads recorded during this session</caption>
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">When</th>
                  <th scope="col" className="px-3 py-2 font-medium">What</th>
                  <th scope="col" className="px-3 py-2 font-medium">Record</th>
                  <th scope="col" className="px-3 py-2 font-medium">By</th>
                </tr>
              </thead>
              <tbody>
                {actions.map((a) => (
                  <tr key={a.id} className="border-t border-slate-100">
                    <td className="whitespace-nowrap px-3 py-2 text-slate-600">{when(a.createdAt)}</td>
                    <td className="px-3 py-2 font-mono text-xs">{a.action}</td>
                    <td className="px-3 py-2 text-slate-600">{[a.resourceType, a.resourceId].filter(Boolean).join(' ') || '—'}</td>
                    <td className="px-3 py-2 text-slate-600">{a.actorName ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {s.actionCount > actions.length && <p className="text-xs text-slate-500">Showing the latest {actions.length}.</p>}
      </section>
      {ending && <EndSupportDialog session={s} onClose={() => setEnding(false)} />}
    </section>
  );
}
