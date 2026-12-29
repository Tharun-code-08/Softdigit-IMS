import { BarChart } from '@/components/ui/BarChart';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EmptyRow, Section, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatTile } from '@/components/ui/StatTile';
import { fmt, securityApi, SECURITY_KIND_LABEL, SECURITY_KINDS, type SecurityKind } from '@/lib/incidents-api';
import { Select } from '@/components/ui/Select';
import { formatTime } from '@/lib/format';
import { rowOpenProps } from '@/lib/row-open';

const REASON_LABEL: Record<string, string> = {
  NOT_PLATFORM_ADMIN: 'Not a platform admin',
  PLATFORM_ADMIN_MFA_REQUIRED: 'Admin without two-step verification',
  PLATFORM_SUPPORT_SESSION: 'During a support session',
  PLATFORM_ALLOWLIST_UNSET: 'Allowlist not configured',
  INVALID_PASSWORD: 'Wrong password',
  ACCOUNT_LOCKED: 'Account locked',
};
const label = (r: string) => REASON_LABEL[r] ?? r.toLowerCase().replace(/_/g, ' ');

function Source({ children }: { children: ReactNode }) {
  return <p className="text-xs text-slate-500">Source: {children}</p>;
}

/** A row of small bars, one per bucket; each bar is labelled for screen readers. */
function Bars({ points, title }: { points: { key: string; count: number }[]; title: string }) {
  if (!points.length) return <p className="text-xs text-slate-500">None in this period.</p>;
  return (
    <BarChart
      height="h-12 gap-0.5"
      barClassName="w-3"
      colours={['bg-chart-1']}
      label={`${title}: ${points.map((p) => `${p.key} ${p.count}`).join(', ')}`}
      bars={points.map((p) => ({ key: p.key, title: `${p.key}: ${p.count}`, values: [p.count] }))}
    />
  );
}

function EventsTable({ days }: { days: number }) {
  const [kind, setKind] = useState<SecurityKind | ''>('');
  const [show, setShow] = useState(false);
  const events = useQuery({ queryKey: ['security-events', kind, days], queryFn: () => securityApi.events({ kind: kind || undefined, days }), enabled: show });
  return (
    <Section
      title="Recorded events"
      description="Addresses and account IDs for investigation. Opening this list is recorded on the audit trail."
      actions={
        <span className="flex items-center gap-2">
          <label>
            <span className="sr-only">Event kind</span>
            <Select className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" value={kind} onChange={(e) => setKind(e.target.value as SecurityKind | '')}>
              <option value="">Every kind</option>
              {SECURITY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {SECURITY_KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </label>
          {!show && (
            <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setShow(true)}>
              Show events
            </button>
          )}
        </span>
      }
    >
      {show && (
        <>
          {events.isError && <InlineError error={events.error} onRetry={() => void events.refetch()} />}
          <Table caption="Security events" head={<><th className={th}>When</th><th className={th}>Event</th><th className={th}>Account</th><th className={th}>Address</th><th className={th}>Detail</th></>}>
            {events.isPending && <EmptyRow cols={5}>Loading…</EmptyRow>}
            {events.data && events.data.items.length === 0 && <EmptyRow cols={5}>None recorded in this period.</EmptyRow>}
            {events.data?.items.map((e) => (
              <tr key={e.id}>
                <td className={`${td} whitespace-nowrap`}>{fmt(e.occurredAt)}</td>
                <td className={td}>{SECURITY_KIND_LABEL[e.kind] ?? e.kind}</td>
                <td className={td}>{e.userId ? <Link to={`/users/${e.userId}`} className="text-sky-800 hover:underline">{e.name}</Link> : <span className="text-slate-500">none</span>}</td>
                <td className={`${td} font-mono text-xs`}>{e.ipAddress ?? 'n/a'}</td>
                <td className={td}>
                  {e.detail && <span className="block">{label(e.detail)}</span>}
                  {e.path && <span className="block font-mono text-xs text-slate-500">{e.path}</span>}
                  {e.requestId && (
                    <Link to={`/operations/trace?id=${encodeURIComponent(e.requestId)}`} className="block font-mono text-xs text-sky-800 hover:underline">
                      {e.requestId}
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Section>
  );
}

/**
 * Security Center (Control Center release 8): what the product records about sign-ins, sessions, support access and
 * refused admin requests. A visibility layer, not a monitoring system.
 */
export function SecurityCenterPage() {
  const navigate = useNavigate();
  const [days, setDays] = useState(7);
  const q = useQuery({ queryKey: ['security-summary', days], queryFn: () => securityApi.summary(days) });
  const retention = useQuery({ queryKey: ['security-retention'], queryFn: securityApi.retention });
  const s = q.data;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Security"
        description={s?.note ?? 'What the product records about sign-ins, sessions, support access and refused admin requests.'}
        actions={
          <label className="text-sm">
            <span className="mr-2 text-slate-600">Period</span>
            <Select className="rounded-md border border-slate-300 bg-white px-2 py-1.5" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[1, 7, 30, 90].map((d) => (
                <option key={d} value={d}>
                  {d === 1 ? 'Last day' : `Last ${d} days`}
                </option>
              ))}
            </Select>
          </label>
        }
      />
      {q.isError && <InlineError error={q.error} onRetry={() => void q.refetch()} />}
      {s && (
        <>
          {s.eventsRecordedFrom && <p className="text-xs text-slate-500">Security events are recorded from {fmt(s.eventsRecordedFrom)}. Earlier periods show only what other records hold.</p>}
          {s.droppedOnThisInstance > 0 && <p className="text-xs text-amber-800">{s.droppedOnThisInstance} events were not stored by this server because of the flood limit (30 per kind and address per minute).</p>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatTile label="Refused admin requests" value={s.deniedAdmin.total.toLocaleString()} />
            <StatTile label="Failed sign-ins, known accounts" value={s.signIns.failedByDay.reduce((a, d) => a + d.count, 0).toLocaleString()} />
            <StatTile label="Sign-ins for unknown addresses" value={s.signIns.unknownAccount.toLocaleString()} />
            <StatTile label="Accounts locked now" value={s.signIns.lockedNow.length.toLocaleString()} />
          </div>

          <Section title="Refused Control Center requests" description="Anyone reaching a platform route without being a platform admin, or an admin refused for missing two-step verification.">
            <Source>{s.deniedAdmin.source}</Source>
            <Bars title="Refused per hour, last day" points={s.deniedAdmin.lastDayByHour.map((h) => ({ key: formatTime(h.hour), count: h.count }))} />
            <div className="grid gap-4 md:grid-cols-2">
              <Table caption="Refused by reason" head={<><th className={th}>Reason</th><th className={thNum}>Count</th></>}>
                {s.deniedAdmin.byReason.length === 0 && <EmptyRow cols={2}>None.</EmptyRow>}
                {s.deniedAdmin.byReason.map((r) => (
                  <tr key={r.reason}>
                    <td className={td}>{label(r.reason)}</td>
                    <td className={tdNum}>{r.count}</td>
                  </tr>
                ))}
              </Table>
              <Table caption="Accounts refused most" head={<><th className={th}>Account</th><th className={thNum}>Count</th></>}>
                {s.deniedAdmin.topAccounts.length === 0 && <EmptyRow cols={2}>None.</EmptyRow>}
                {s.deniedAdmin.topAccounts.map((a) => (
                  <tr key={a.userId ?? a.name} {...rowOpenProps(!!a.userId && (() => navigate(`/users/${a.userId}`)))}>
                    <td className={td}>{a.userId ? <Link to={`/users/${a.userId}`} className="text-sky-800 hover:underline">{a.name}</Link> : a.name}</td>
                    <td className={tdNum}>{a.count}</td>
                  </tr>
                ))}
              </Table>
            </div>
          </Section>

          <Section title="Sign-ins and lockouts">
            <Source>{s.signIns.source}</Source>
            <Bars title="Failed sign-ins per day" points={s.signIns.failedByDay.map((d) => ({ key: d.day, count: d.count }))} />
            <div className="grid gap-4 md:grid-cols-2">
              <Table caption="Repeated failed sign-ins" head={<><th className={th}>Account (3 or more failures)</th><th className={thNum}>Failures</th></>}>
                {s.signIns.repeatedFailures.length === 0 && <EmptyRow cols={2}>None.</EmptyRow>}
                {s.signIns.repeatedFailures.map((a) => (
                  <tr key={a.userId ?? a.name} {...rowOpenProps(!!a.userId && (() => navigate(`/users/${a.userId}`)))}>
                    <td className={td}>{a.userId ? <Link to={`/users/${a.userId}`} className="text-sky-800 hover:underline">{a.name}</Link> : a.name}</td>
                    <td className={tdNum}>{a.count}</td>
                  </tr>
                ))}
              </Table>
              <Table caption="Locked now" head={<><th className={th}>Locked account</th><th className={th}>Until</th></>}>
                {s.signIns.lockedNow.length === 0 && <EmptyRow cols={2}>No account is locked.</EmptyRow>}
                {s.signIns.lockedNow.map((u) => (
                  <tr key={u.userId} {...rowOpenProps(() => navigate(`/users/${u.userId}`))}>
                    <td className={td}>
                      <Link to={`/users/${u.userId}`} className="text-sky-800 hover:underline">{u.name}</Link>
                    </td>
                    <td className={`${td} whitespace-nowrap`}>{fmt(u.lockedUntil)}</td>
                  </tr>
                ))}
              </Table>
            </div>
            <p className="text-sm text-slate-700">
              {s.signIns.lockouts} lockout{s.signIns.lockouts === 1 ? '' : 's'} recorded in this period. Unlock a person from their page under Users.
            </p>
          </Section>

          <Section title="Two-step verification and sessions">
            <Source>{s.mfaAndSessions.source}</Source>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatTile label="Two-step resets by SoftDigit" value={s.mfaAndSessions.mfaResets.length.toLocaleString()} />
              <StatTile label="Two-step turned off by people" value={s.mfaAndSessions.twoStepTurnedOff.toLocaleString()} />
              <StatTile label="Sessions ended by SoftDigit" value={s.mfaAndSessions.sessionsEndedByPlatform.toLocaleString()} />
              <StatTile label="Refresh tokens reused" value={s.mfaAndSessions.refreshTokenReuse.toLocaleString()} />
            </div>
            {s.mfaAndSessions.sessionsRevoked.length > 0 && (
              <p className="text-sm text-slate-700">
                Revocations: {s.mfaAndSessions.sessionsRevoked.map((r) => `${r.count} by ${r.by === 'self' ? 'the person' : r.by === 'workspace_admin' ? 'a workspace admin' : r.by}`).join(', ')}.
              </p>
            )}
            {s.mfaAndSessions.refreshTokenReuse > 0 && <p className="text-sm text-amber-800">A reused refresh token can mean a stolen session. The person's sessions were ended when it happened.</p>}
          </Section>

          <Section title="Support access" description="Read-only sessions into a workspace, approved by its owner.">
            <Source>{s.supportAccess.source}</Source>
            <p className="text-sm text-slate-700">
              {s.supportAccess.started} started and {s.supportAccess.ended} ended in this period.{' '}
              <Link to="/support-access" className="text-sky-800 hover:underline">
                Open support access
              </Link>
            </p>
            <Table caption="Active support sessions" head={<><th className={th}>Workspace</th><th className={th}>Operator</th><th className={th}>Ends</th></>}>
              {s.supportAccess.activeNow.length === 0 && <EmptyRow cols={3}>None active.</EmptyRow>}
              {s.supportAccess.activeNow.map((a) => (
                <tr key={a.id} {...rowOpenProps(() => navigate(`/support-access/${a.id}`))}>
                  <td className={td}>
                    <Link to={`/support-access/${a.id}`} className="text-sky-800 hover:underline">{a.companyName}</Link>
                  </td>
                  <td className={td}>{a.operator}</td>
                  <td className={`${td} whitespace-nowrap`}>{fmt(a.expiresAt)}</td>
                </tr>
              ))}
            </Table>
          </Section>

          <Section title="Rate limits">
            <Source>{s.rateLimits.source}</Source>
            <Bars title="Organisation rate-limit refusals per day" points={s.rateLimits.byDay.map((d) => ({ key: d.day, count: d.count }))} />
            {s.rateLimits.throttledByDay && (
              <Bars title={`Throttled requests (429) per day: ${(s.rateLimits.throttled ?? 0).toLocaleString()} in the period`} points={s.rateLimits.throttledByDay.map((d) => ({ key: d.day, count: d.count }))} />
            )}
          </Section>
        </>
      )}

      <EventsTable days={days} />

      <Section title="Data retention" description={retention.data?.note}>
        {retention.isError && <InlineError error={retention.error} onRetry={() => void retention.refetch()} />}
        <Table caption="Data retention" head={<><th className={th}>Store</th><th className={th}>Kept</th><th className={th}>Holds</th></>}>
          {retention.isPending && <EmptyRow cols={3}>Loading…</EmptyRow>}
          {retention.data?.rows.map((r) => (
            <tr key={r.store}>
              <td className={td}>
                {r.store}
                <span className="block font-mono text-xs text-slate-500">{r.source}</span>
              </td>
              <td className={td}>{r.kept}</td>
              <td className={`${td} text-slate-600`}>{r.holds}</td>
            </tr>
          ))}
        </Table>
      </Section>
    </div>
  );
}
