import { useQuery } from '@tanstack/react-query';
import { EmptyRow, Section, Table, td, th } from '@/components/OpsBits';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { monitoringApi, type ScheduleRow } from '@/lib/monitoring-api';
import { when } from '@/lib/ops-api';

function cadence(s: ScheduleRow) {
  if (s.pattern) return `${s.pattern}${s.tz ? ` (${s.tz})` : ' (UTC)'}`;
  if (s.everyMs) return s.everyMs >= 3_600_000 ? `every ${Math.round(s.everyMs / 3_600_000)} h` : `every ${Math.round(s.everyMs / 60_000)} min`;
  return '–';
}

/** Every repeating job (release 12): when it runs, its next run, and how its last run went. Read only. */
export function SchedulesPage() {
  const q = useQuery({ queryKey: ['ops', 'schedules'], queryFn: monitoringApi.schedules, refetchInterval: 60_000 });
  const late = (q.data?.schedules ?? []).filter((s) => s.late).length;
  return (
    <div className="space-y-6">
      <PageHeader title="Schedules" description="Jobs that run on a timetable, such as the health check every 5 minutes and the daily renewal emails. Times are UTC unless shown." />
      {q.isError && <InlineError error={q.error} onRetry={() => void q.refetch()} />}
      <Section title="Repeating jobs" description={q.data ? (late ? `${late} late or failing.` : 'All on time.') : undefined}>
        <Table
          caption="Repeating jobs"
          head={
            <>
              <th className={th}>Job</th>
              <th className={th}>Queue</th>
              <th className={th}>Runs</th>
              <th className={th}>Next run</th>
              <th className={th}>Last run</th>
              <th className={th}>Result</th>
            </>
          }
        >
          {q.isPending && <EmptyRow cols={6}>Loading…</EmptyRow>}
          {q.data && q.data.schedules.length === 0 && <EmptyRow cols={6}>No repeating jobs found in this process.</EmptyRow>}
          {q.data?.schedules.map((s) => (
            <tr key={`${s.queue}:${s.key}`}>
              <td className={td}>{s.name || s.key || '–'}</td>
              <td className={`${td} text-slate-600`}>{s.queue}</td>
              <td className={`${td} font-mono text-xs`}>{cadence(s)}</td>
              <td className={td}>{s.nextRunAt ? when(s.nextRunAt) : '–'}</td>
              <td className={td}>{s.lastRunAt ? when(s.lastRunAt) : 'Not run since the last restart'}</td>
              <td className={td}>
                {s.lastState === 'failed' ? (
                  <>
                    <StatusBadge status="FAILED" tone="danger" label="failed" />
                    {s.lastError && <span className="block text-xs text-red-700">{s.lastError}</span>}
                  </>
                ) : s.late ? (
                  <StatusBadge status="LATE" tone="warning" label="late" />
                ) : s.lastState ? (
                  <StatusBadge status="OK" tone="success" label="ok" />
                ) : (
                  <span className="text-slate-400">–</span>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Section>
    </div>
  );
}
