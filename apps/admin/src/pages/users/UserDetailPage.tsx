import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { UserActionDialog } from '@/components/UserActionDialog';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { usersApi, when, type UserAction } from '@/lib/users-api';
import { UserBadges } from './UsersPage';

const ACTION_LABEL: Record<string, string> = {
  platform_user_unlock: 'Sign-in unlocked',
  platform_user_mfa_reset: 'Two-step sign-in reset',
  platform_user_sessions_end: 'All sessions ended',
};

/** The ways a person confirms a sign-in: mobile codes (the main way) and/or an authenticator app. */
function mfaWays(mfa: { method: string | null; mobile?: boolean; app?: boolean }): string {
  const ways = [mfa.mobile && 'Mobile code (main way)', mfa.app && 'Authenticator app'].filter(Boolean);
  if (ways.length) return ways.join(' and ');
  // Answers from before the two flags existed.
  return mfa.method === 'SMS' ? 'Mobile code' : 'Authenticator app';
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  );
}

/**
 * One person: their account, the workspaces they belong to with the role in each, two-step status, open sessions and
 * what SoftDigit has done to the account. Opening this page is recorded on the platform audit trail.
 */
export function UserDetailPage() {
  const { userId = '' } = useParams();
  const [action, setAction] = useState<UserAction | null>(null);
  const detail = useQuery({ queryKey: ['user', userId], queryFn: () => usersApi.detail(userId) });

  if (detail.isPending)
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading account">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (detail.isError) return <InlineError error={detail.error} onRetry={() => detail.refetch()} />;
  const { user, memberships, sessions, actions } = detail.data;
  const canAct = !user.isSelf && !user.deletedAt;

  return (
    <section className="space-y-6">
      <div>
        <Link to="/users" className="text-sm text-slate-600 hover:underline">
          ← Users
        </Link>
      </div>
      <PageHeader
        title={user.name}
        description={
          <span className="break-all">
            {user.email}
            {user.phoneVerified && ' · verified mobile number'}
          </span>
        }
        actions={
          canAct ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Account actions">
              {user.locked && (
                <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setAction('unlock')}>
                  Unlock sign-in…
                </button>
              )}
              {user.mfa.enabled && (
                <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setAction('mfa_reset')}>
                  Reset two-step…
                </button>
              )}
              <button type="button" className={buttonClass('danger', 'sm')} onClick={() => setAction('sessions_end')}>
                End all sessions…
              </button>
            </div>
          ) : null
        }
      />
      <UserBadges user={{ ...user, mfaEnabled: user.mfa.enabled }} />
      {user.isSelf && <p className="text-sm text-slate-600">This is your own account. Change it from your own account settings.</p>}
      {user.locked && (
        <p role="status" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          Signing in is locked until {when(user.lockedUntil)} after {user.failedLoginCount} failed attempt{user.failedLoginCount === 1 ? '' : 's'}.
        </p>
      )}

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        {[
          ['Account created', when(user.createdAt)],
          ['Last sign-in', when(user.lastLoginAt)],
          ['Password changed', when(user.passwordChangedAt)],
          ['Two-step method', user.mfa.enabled ? `${mfaWays(user.mfa)} since ${when(user.mfa.enrolledAt)}` : 'Off'],
          ['Backup codes left', user.mfa.enabled ? String(user.mfa.backupCodesLeft) : '—'],
          ['Trusted two-step devices', String(user.mfa.trustedDevices)],
          ...(user.sessionsEndedAt ? [['All sessions last ended', when(user.sessionsEndedAt)]] : []),
          ...(user.onboardingStage !== 'DONE' ? [['Sign-up step', user.onboardingStage.toLowerCase().replace(/_/g, ' ')]] : []),
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-slate-500">{label}</dt>
            <dd className="text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>

      <Section title="Workspaces">
        <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Workspaces and roles</caption>
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Workspace</th>
                <th scope="col" className="px-3 py-2 font-medium">Role here</th>
                <th scope="col" className="px-3 py-2 font-medium">Membership</th>
                <th scope="col" className="px-3 py-2 font-medium">Last opened</th>
              </tr>
            </thead>
            <tbody>
              {memberships.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-3 text-slate-500">
                    Not a member of any workspace.
                  </td>
                </tr>
              )}
              {memberships.map((m) => (
                <tr key={m.companyId} className="border-t border-slate-100">
                  <th scope="row" className="px-3 py-2 font-normal">
                    <Link to={`/tenants/${m.companyId}`} className="font-medium text-slate-900 hover:underline">
                      {m.companyName}
                    </Link>
                    <div className="text-xs text-slate-500">
                      {m.companyCode}
                      {m.companyState === 'suspended' && ' · suspended by SoftDigit'}
                      {m.companyState === 'inactive' && ' · deleted'}
                    </div>
                  </th>
                  <td className="px-3 py-2">{m.role.toLowerCase().replace(/_/g, ' ')}</td>
                  <td className="px-3 py-2">
                    <StatusBadge status={m.status} />
                  </td>
                  <td className="px-3 py-2 text-slate-600">{when(m.lastUsedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={`Open sessions (${sessions.length})`}>
        <p className="text-xs text-slate-500">Network addresses are shortened on purpose. Device names come from the browser or app.</p>
        <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Open sessions</caption>
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Device</th>
                <th scope="col" className="px-3 py-2 font-medium">Workspace</th>
                <th scope="col" className="px-3 py-2 font-medium">Network</th>
                <th scope="col" className="px-3 py-2 font-medium">Signed in</th>
                <th scope="col" className="px-3 py-2 font-medium">Last active</th>
              </tr>
            </thead>
            <tbody>
              {sessions.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-3 text-slate-500">
                    No open sessions.
                  </td>
                </tr>
              )}
              {sessions.map((s) => (
                <tr key={s.id} className="border-t border-slate-100">
                  <th scope="row" className="px-3 py-2 font-normal">
                    {s.device}
                    <div className="text-xs text-slate-500">
                      {s.client} · {s.signInMethod}
                    </div>
                  </th>
                  <td className="px-3 py-2">{s.companyName ?? '—'}</td>
                  <td className="px-3 py-2 font-mono text-xs">{s.ipHint ?? '—'}</td>
                  <td className="px-3 py-2 text-slate-600">{when(s.createdAt)}</td>
                  <td className="px-3 py-2 text-slate-600">{when(s.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Done by SoftDigit">
        {actions.length === 0 ? (
          <p className="text-sm text-slate-500">No account actions yet.</p>
        ) : (
          <ol className="space-y-2">
            {actions.map((a) => (
              <li key={a.id} className="rounded-md border border-slate-200 bg-white p-3 text-sm">
                <div className="font-medium text-slate-900">{ACTION_LABEL[a.platformAction] ?? a.platformAction}</div>
                <div className="text-xs text-slate-500">
                  {when(a.createdAt)}
                  {a.adminName && ` · ${a.adminName}`}
                  {a.outcome && a.outcome !== 'success' && ` · ${a.outcome}`}
                </div>
                {a.reason && <p className="mt-1 text-slate-700">Reason: {a.reason}</p>}
              </li>
            ))}
          </ol>
        )}
      </Section>

      {action && <UserActionDialog detail={detail.data} action={action} onClose={() => setAction(null)} />}
    </section>
  );
}
