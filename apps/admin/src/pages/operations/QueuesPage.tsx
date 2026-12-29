import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyRow, ReasonedAction, Section, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { opsApi, when, type FailedJob, type QueueRow } from '@/lib/ops-api';
import { Select } from '@/components/ui/Select';
import { rowOpenProps } from '@/lib/row-open';

const n = (v: number | null) => (v === null ? '–' : v);

type Pending = { kind: 'pause' | 'resume'; queue: string } | { kind: 'retry'; queue: string; job: FailedJob } | null;

function FailureDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const detail = useQuery({ queryKey: ['ops', 'failure', id], queryFn: () => opsApi.jobFailure(id) });
  const d = detail.data;
  return (
    <Dialog title="Failed job" description="Error text and stack are redacted before they reach this screen. The job's data is never shown." onClose={onClose} size="lg">
      {detail.isError && <InlineError error={detail.error} />}
      {detail.isPending && <p className="text-sm text-slate-500">Loading…</p>}
      {d && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-slate-500">Queue</dt>
          <dd>{d.queue}</dd>
          <dt className="text-slate-500">Job</dt>
          <dd>
            {d.jobName} {d.jobId && <span className="font-mono text-xs">#{d.jobId}</span>}
          </dd>
          <dt className="text-slate-500">Failed</dt>
          <dd>{when(d.failedAt)}</dd>
          <dt className="text-slate-500">Attempts</dt>
          <dd>{d.attempts}</dd>
          <dt className="text-slate-500">Error</dt>
          <dd>
            {d.errorName && <strong>{d.errorName}: </strong>}
            {d.errorMsg ?? 'No message'}
          </dd>
          {d.correlationId && (
            <>
              <dt className="text-slate-500">Request</dt>
              <dd>
                <Link className="font-mono text-xs underline" to={`/operations/trace?id=${d.correlationId}`} onClick={onClose}>
                  {d.correlationId}
                </Link>
              </dd>
            </>
          )}
          {d.companyId && (
            <>
              <dt className="text-slate-500">Tenant</dt>
              <dd>
                <Link className="underline" to={`/tenants/${d.companyId}`} onClick={onClose}>
                  Open tenant
                </Link>
              </dd>
            </>
          )}
          <dt className="text-slate-500">Run again</dt>
          <dd>{d.retry.allowed ? 'Allowed from the queue list while BullMQ still keeps the job.' : d.retry.why}</dd>
          {d.stack && (
            <>
              <dt className="text-slate-500">Stack</dt>
              <dd>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">{d.stack}</pre>
              </dd>
            </>
          )}
        </dl>
      )}
    </Dialog>
  );
}

/** Queues and failed jobs (Control Center release 7). Retry only where running a job twice cannot repeat a business action. */
export function QueuesPage() {
  const client = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const selected = params.get('queue');
  const [pending, setPending] = useState<Pending>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [failureQueue, setFailureQueue] = useState('');
  const queues = useQuery({ queryKey: ['ops', 'queues'], queryFn: opsApi.queues, refetchInterval: 30_000 });
  const failed = useQuery({ queryKey: ['ops', 'failed', selected], queryFn: () => opsApi.failed(selected!), enabled: !!selected });
  const failures = useQuery({ queryKey: ['ops', 'failures', failureQueue], queryFn: () => opsApi.jobFailures({ queue: failureQueue || undefined, days: 7 }) });
  const refresh = () => void client.invalidateQueries({ queryKey: ['ops'] });
  const select = (name: string | null) => setParams(name ? { queue: name } : {});
  const row = (name: string) => queues.data?.queues.find((q) => q.name === name);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Queues and jobs"
        description="Background work by queue. No job data is shown, only references to follow it."
        actions={
          <Link to="/operations/trace" className={buttonClass('secondary')}>
            Find a request
          </Link>
        }
      />

      <Section title="Queues" description="Counts refresh every 30 seconds. Failed jobs are kept by each queue for its own retention.">
        {queues.isError ? (
          <InlineError error={queues.error} onRetry={() => void queues.refetch()} />
        ) : (
          <Table
            caption="Queues"
            head={
              <>
                <th className={th}>Queue</th>
                <th className={thNum}>Waiting</th>
                <th className={thNum}>Active</th>
                <th className={thNum}>Failed (1 h)</th>
                <th className={thNum}>Failed kept</th>
                <th className={thNum}>Oldest wait</th>
                <th className={thNum}>Workers</th>
                <th className={th}>Run again</th>
                <th className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </>
            }
          >
            {queues.isPending && <EmptyRow cols={9}>Loading…</EmptyRow>}
            {queues.data?.queues.map((q: QueueRow) => (
              <tr key={q.name} className={q.name === selected ? 'bg-sky-50' : undefined} {...rowOpenProps(() => select(q.name === selected ? null : q.name))}>
                <td className={td}>
                  <span className="font-mono text-xs">{q.name}</span> {q.paused && <StatusBadge status="PAUSED" tone="warning" label="paused" />}
                  {q.error && <span className="block text-xs text-red-700">{q.error}</span>}
                </td>
                <td className={tdNum}>{n(q.waiting)}</td>
                <td className={tdNum}>{n(q.active)}</td>
                <td className={tdNum}>{n(q.failedLastHour)}</td>
                <td className={tdNum}>{n(q.failedKept)}</td>
                <td className={tdNum}>{q.oldestWaitMinutes === null ? '–' : `${q.oldestWaitMinutes} min`}</td>
                <td className={tdNum}>{q.workers === 0 && (q.waiting ?? 0) > 0 ? <span className="font-medium text-red-700">0</span> : n(q.workers)}</td>
                <td className={td}>
                  <span title={q.retry.why}>{q.retry.allowed ? 'Allowed' : 'Not from here'}</span>
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => select(q.name === selected ? null : q.name)} aria-pressed={q.name === selected}>
                    Failed jobs
                  </button>
                  {q.paused !== null && (
                    <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setPending({ kind: q.paused ? 'resume' : 'pause', queue: q.name })}>
                      {q.paused ? 'Resume…' : 'Pause…'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {selected && (
        <Section title={`Failed jobs: ${selected}`} description={failed.data?.retry.why ?? row(selected)?.retry.why}>
          {failed.isError ? (
            <InlineError error={failed.error} onRetry={() => void failed.refetch()} />
          ) : (
            <Table
              caption={`Failed jobs in ${selected}`}
              head={
                <>
                  <th className={th}>Job</th>
                  <th className={th}>Failed</th>
                  <th className={thNum}>Attempts</th>
                  <th className={th}>Error (redacted)</th>
                  <th className={th}>Request</th>
                  <th className={th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </>
              }
            >
              {failed.isPending && <EmptyRow cols={6}>Loading…</EmptyRow>}
              {failed.data?.jobs.length === 0 && <EmptyRow cols={6}>No failed jobs kept in this queue.</EmptyRow>}
              {failed.data?.jobs.map((j) => (
                <tr key={j.id ?? j.queuedAt}>
                  <td className={td}>
                    {j.name} <span className="font-mono text-xs text-slate-500">#{j.id}</span>
                  </td>
                  <td className={td}>{when(j.finishedAt)}</td>
                  <td className={tdNum}>
                    {j.attemptsMade}/{j.attempts}
                  </td>
                  <td className={`${td} max-w-md text-slate-600`}>{j.failedReason ?? '–'}</td>
                  <td className={td}>
                    {j.correlationId ? (
                      <Link className="font-mono text-xs underline" to={`/operations/trace?id=${j.correlationId}`}>
                        {j.correlationId.slice(0, 8)}…
                      </Link>
                    ) : (
                      '–'
                    )}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>
                    {failed.data.retry.allowed && j.id && (
                      <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setPending({ kind: 'retry', queue: selected, job: j })}>
                        Run again…
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Section>
      )}

      <Section
        title="Recorded failures"
        description="Jobs that used every attempt, kept in the database (last 7 days). Open one for its redacted stack; opening is audited."
        actions={
          <label className="text-sm text-slate-600">
            Queue{' '}
            <Select value={failureQueue} onChange={(e) => setFailureQueue(e.target.value)} className="rounded-md border border-slate-300 bg-white px-2 py-1">
              <option value="">All</option>
              {failures.data?.byQueue.map((b) => (
                <option key={b.queue} value={b.queue}>
                  {b.queue} ({b.failed})
                </option>
              ))}
            </Select>
          </label>
        }
      >
        {failures.isError ? (
          <InlineError error={failures.error} onRetry={() => void failures.refetch()} />
        ) : (
          <Table
            caption="Recorded job failures"
            head={
              <>
                <th className={th}>When</th>
                <th className={th}>Queue / job</th>
                <th className={th}>Error (redacted)</th>
                <th className={thNum}>Attempts</th>
                <th className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </>
            }
          >
            {failures.isPending && <EmptyRow cols={5}>Loading…</EmptyRow>}
            {failures.data?.failures.length === 0 && <EmptyRow cols={5}>No recorded failures in the last 7 days.</EmptyRow>}
            {failures.data?.failures.map((f) => (
              <tr key={f.id} {...rowOpenProps(() => setDetail(f.id))}>
                <td className={`${td} whitespace-nowrap`}>{when(f.failedAt)}</td>
                <td className={td}>
                  <span className="font-mono text-xs">{f.queue}</span> · {f.jobName}
                </td>
                <td className={`${td} max-w-md text-slate-600`}>{f.errorMsg ?? '–'}</td>
                <td className={tdNum}>{f.attempts}</td>
                <td className={td}>
                  <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setDetail(f.id)}>
                    Details
                  </button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {detail && <FailureDetail id={detail} onClose={() => setDetail(null)} />}

      {pending?.kind === 'retry' && (
        <ReasonedAction
          title={`Run job #${pending.job.id} again?`}
          confirmLabel="Run again"
          run={(reason, requestId) => opsApi.retry(pending.queue, pending.job.id!, { reason, requestId })}
          onDone={(r) => {
            setPending(null);
            toast.show(r.replayed ? 'Already sent: the job was queued once.' : 'Job queued again.');
            refresh();
          }}
          onCancel={() => setPending(null)}
        >
          <p>
            <strong>{pending.job.name}</strong> on <span className="font-mono">{pending.queue}</span> goes back to the queue once. If it has already been run again, this is refused.
          </p>
        </ReasonedAction>
      )}
      {pending?.kind === 'pause' && (
        <ReasonedAction
          title={`Pause ${pending.queue}?`}
          confirmLabel="Pause queue"
          tone="danger"
          requireText={pending.queue}
          run={(reason, requestId) => opsApi.pause(pending.queue, { reason, requestId, confirm: pending.queue })}
          onDone={() => {
            setPending(null);
            toast.show('Queue paused.');
            refresh();
          }}
          onCancel={() => setPending(null)}
        >
          <p>Workers stop taking new jobs from this queue on every server. Jobs already running finish. New jobs wait until you resume it.</p>
        </ReasonedAction>
      )}
      {pending?.kind === 'resume' && (
        <ReasonedAction
          title={`Resume ${pending.queue}?`}
          confirmLabel="Resume queue"
          run={(reason, requestId) => opsApi.resume(pending.queue, { reason, requestId })}
          onDone={() => {
            setPending(null);
            toast.show('Queue resumed.');
            refresh();
          }}
          onCancel={() => setPending(null)}
        >
          <p>Workers start taking jobs again, including everything that waited while it was paused ({n(row(pending.queue)?.waiting ?? null)} now).</p>
        </ReasonedAction>
      )}
    </div>
  );
}
