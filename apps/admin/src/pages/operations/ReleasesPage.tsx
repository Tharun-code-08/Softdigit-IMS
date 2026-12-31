import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { EmptyRow, ReasonedAction, Section, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { monitoringApi, type AppVersionsPart, type MinVersions, type ReleasesView } from '@/lib/monitoring-api';
import { bytes, when } from '@/lib/ops-api';
import { PhoneSwitches } from './PhoneSwitches';

function Versions({ label, part, minimum }: { label: string; part: AppVersionsPart; minimum: string | null }) {
  return (
    <div>
      <h3 className="text-sm font-medium text-slate-900">
        {label}: {part.devices} {part.devices === 1 ? 'device' : 'devices'} in 30 days
        {minimum && part.belowMinimum > 0 && <span className="ml-2 text-amber-800">{part.belowMinimum} below {minimum}</span>}
      </h3>
      <ul className="text-sm text-slate-700">
        {part.versions.slice(0, 6).map((v) => (
          <li key={v.version}>
            {v.version}: {v.devices}
          </li>
        ))}
        {part.versions.length === 0 && <li className="text-slate-400">None reported</li>}
      </ul>
    </div>
  );
}

/**
 * Release 12: what is running and when it shipped, the last database backup and restore drill, the outside heartbeat
 * and website checks, phone app versions in use, the minimum app versions, and the phone app sections switched off.
 */
export function ReleasesPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ops', 'releases'], queryFn: monitoringApi.releases });
  const [adding, setAdding] = useState(false);
  const [release, setRelease] = useState({ version: '', commitSha: '', notes: '' });
  const [minDraft, setMinDraft] = useState<MinVersions | null>(null);
  const [savingMin, setSavingMin] = useState(false);
  const d = q.data;
  const min = minDraft ?? d?.minimumVersions ?? null;
  const set = (next: ReleasesView) => qc.setQueryData(['ops', 'releases'], next);

  return (
    <div className="space-y-6">
      <PageHeader title="Releases & backups" description={d ? `Running ${d.running ?? 'a release that reports no version (set APP_VERSION and APP_COMMIT_SHA)'}.` : 'What is running, and whether the data is safe.'} />
      {q.isError && <InlineError error={q.error} onRetry={() => void q.refetch()} />}

      {d && (
        <Section title="Backups" description="From the status file the server's backup and restore-drill scripts write.">
          {!d.backups.configured ? (
            <p className="text-sm text-amber-800">Not set up: set PLATFORM_BACKUP_STATUS_FILE and have the backup scripts write it. Until then no backup alert can fire.</p>
          ) : d.backups.error ? (
            <p className="text-sm text-red-700">{d.backups.error}</p>
          ) : (
            <dl className="grid gap-2 text-sm md:grid-cols-2">
              <div>
                <dt className="text-slate-500">Last backup</dt>
                <dd>
                  {d.backups.lastBackupAt ? `${when(d.backups.lastBackupAt)} (${d.backups.backupAgeHours} h ago${d.backups.lastBackupBytes ? `, ${bytes(d.backups.lastBackupBytes)}` : ''})` : 'None recorded'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Last restore drill</dt>
                <dd>
                  {d.backups.lastRestoreDrillAt ? `${when(d.backups.lastRestoreDrillAt)} (${d.backups.restoreDrillAgeDays} days ago)${d.backups.lastRestoreDrillResult ? `: ${d.backups.lastRestoreDrillResult}` : ''}` : 'None recorded'}
                </dd>
              </div>
            </dl>
          )}
        </Section>
      )}

      {d && (
        <Section title="Outside checks" description="The heartbeat tells an outside monitor this server is alive; if it stops, that monitor raises the alarm. Sites come from PLATFORM_SITE_URLS.">
          <p className="text-sm text-slate-700">
            Heartbeat:{' '}
            {!d.heartbeat.configured ? (
              <span className="text-amber-800">off until PLATFORM_HEARTBEAT_URL is set.</span>
            ) : d.heartbeat.lastPingAt ? (
              <>
                last ping {when(d.heartbeat.lastPingAt)} {d.heartbeat.lastOk ? <StatusBadge status="OK" tone="success" label="ok" /> : <StatusBadge status="FAILED" tone="danger" label={d.heartbeat.lastError ?? 'failed'} />}
              </>
            ) : (
              'set, not pinged yet.'
            )}
          </p>
          <Table caption="Websites" head={<><th className={th}>Address</th><th className={th}>Answer</th><th className={thNum}>Certificate days left</th></>}>
            {d.sites.length === 0 && <EmptyRow cols={3}>No sites set (PLATFORM_SITE_URLS).</EmptyRow>}
            {d.sites.map((s) => (
              <tr key={s.url}>
                <td className={td}>{s.url}</td>
                <td className={td}>{s.ok ? <StatusBadge status="OK" tone="success" label={s.detail} /> : <StatusBadge status="DOWN" tone="danger" label={s.detail} />}</td>
                <td className={tdNum}>{s.certDaysLeft ?? '–'}</td>
              </tr>
            ))}
          </Table>
        </Section>
      )}

      {d && min && (
        <Section title="App versions" description="Phones in use, and the lowest version still served. Below it, the app asks the person to update.">
          <div className="grid gap-4 md:grid-cols-3">
            <Versions label="Android" part={d.apps.android} minimum={d.minimumVersions.android} />
            <Versions label="iPhone" part={d.apps.ios} minimum={d.minimumVersions.ios} />
            <div>
              <h3 className="text-sm font-medium text-slate-900">Desktop</h3>
              <p className="text-sm text-slate-500">{d.apps.desktop.why}</p>
            </div>
          </div>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setSavingMin(true);
            }}
          >
            {(['android', 'ios', 'desktop'] as const).map((k) => (
              <label key={k} className="text-sm">
                Minimum {k === 'ios' ? 'iPhone' : k === 'android' ? 'Android' : 'desktop'}
                <input placeholder="none" value={min[k] ?? ''} onChange={(e) => setMinDraft({ ...min, [k]: e.target.value || null })} className="mt-1 block w-28 rounded-md border border-slate-300 px-2 py-1" />
              </label>
            ))}
            <button type="submit" disabled={!minDraft} className={buttonClass('secondary')}>
              Save minimums…
            </button>
          </form>
        </Section>
      )}

      {d && <PhoneSwitches stored={d.phoneSwitches} />}

      {d && (
        <Section
          title="Releases"
          description="Each API start records its version. Add phone and desktop releases, or a deploy that sets no version, by hand."
          actions={
            <button type="button" className={buttonClass('secondary')} onClick={() => setAdding(true)}>
              Record a release…
            </button>
          }
        >
          <Table caption="Releases" head={<><th className={th}>Version</th><th className={th}>Commit</th><th className={th}>First seen</th><th className={th}>Last started</th><th className={th}>Notes</th></>}>
            {d.releases.length === 0 && <EmptyRow cols={5}>None recorded yet.</EmptyRow>}
            {d.releases.map((r) => (
              <tr key={r.id}>
                <td className={td}>
                  {r.version}
                  {r.source === 'admin' && <span className="block text-xs text-slate-500">added by {r.recordedByEmail}</span>}
                </td>
                <td className={`${td} font-mono text-xs`}>{r.commitSha ? r.commitSha.slice(0, 7) : '–'}</td>
                <td className={td}>{when(r.firstSeenAt)}</td>
                <td className={td}>{r.source === 'boot' ? when(r.lastSeenAt) : '–'}</td>
                <td className={`${td} text-xs`}>{r.notes ?? ''}</td>
              </tr>
            ))}
          </Table>
        </Section>
      )}

      {adding && (
        <ReasonedAction
          title="Record a release"
          confirmLabel="Record"
          disabled={!/^[A-Za-z0-9._+-]{1,80}$/.test(release.version) || release.notes.trim().length < 3 || (release.commitSha !== '' && !/^[0-9a-f]{7,40}$/.test(release.commitSha))}
          run={(reason, requestId) => monitoringApi.addRelease({ version: release.version, notes: release.notes.trim(), ...(release.commitSha ? { commitSha: release.commitSha } : {}), reason, requestId })}
          onDone={(next) => {
            set(next);
            setAdding(false);
            setRelease({ version: '', commitSha: '', notes: '' });
          }}
          onCancel={() => setAdding(false)}
        >
          <div className="grid gap-2 text-sm">
            <label>
              Version
              <input value={release.version} onChange={(e) => setRelease({ ...release, version: e.target.value })} className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-1" placeholder="android-2.4.0" />
            </label>
            <label>
              Commit (optional)
              <input value={release.commitSha} onChange={(e) => setRelease({ ...release, commitSha: e.target.value.trim() })} className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-1 font-mono" />
            </label>
            <label>
              What changed
              <textarea rows={3} value={release.notes} onChange={(e) => setRelease({ ...release, notes: e.target.value })} className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-1" />
            </label>
          </div>
        </ReasonedAction>
      )}
      {savingMin && min && (
        <ReasonedAction
          title="Set the minimum app versions?"
          confirmLabel="Save"
          tone="danger"
          run={(reason, requestId) => monitoringApi.setMinVersions({ ...min, reason, requestId })}
          onDone={() => {
            setSavingMin(false);
            setMinDraft(null);
            void qc.invalidateQueries({ queryKey: ['ops', 'releases'] });
          }}
          onCancel={() => setSavingMin(false)}
        >
          <p className="text-sm text-slate-700">People on an older app are asked to update before they can go on. Check the counts above first.</p>
          <p className="text-sm text-slate-700">With an Android or iPhone minimum set, a phone build that reports no version is asked to update too; the counts leave those out.</p>
        </ReasonedAction>
      )}
    </div>
  );
}
