import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyRow, Section, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { opsApi, when } from '@/lib/ops-api';

const VALID = /^[A-Za-z0-9._-]{8,100}$/;

/**
 * Everything recorded under one request id (the x-request-id a user or a log line gives you). The link
 * /operations/trace?id=… can be shared. Application logs are not stored, so log lines are searched elsewhere.
 */
export function TracePage() {
  const [params, setParams] = useSearchParams();
  const id = params.get('id') ?? '';
  const [input, setInput] = useState(id);
  const [invalid, setInvalid] = useState(false);
  const trace = useQuery({ queryKey: ['ops', 'trace', id], queryFn: () => opsApi.trace(id), enabled: VALID.test(id) });
  const t = trace.data;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = input.trim();
    if (!VALID.test(value)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setParams({ id: value });
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Find a request" description="Audit rows, background work and job failures recorded under a request id." />
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2" noValidate>
        <label className="text-sm">
          <span className="block font-medium text-slate-900">Request id</span>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-invalid={invalid}
            aria-describedby={invalid ? 'trace-invalid' : undefined}
            spellCheck={false}
            className="mt-1 w-[26rem] max-w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm"
            placeholder="for example 3f2b8c1e-…"
          />
        </label>
        <button type="submit" className={buttonClass('primary')}>
          Search
        </button>
        {invalid && (
          <p id="trace-invalid" role="alert" className="w-full text-sm text-red-700">
            A request id is 8 to 100 letters, digits, dots, dashes or underscores.
          </p>
        )}
      </form>

      {trace.isError && <InlineError error={trace.error} onRetry={() => void trace.refetch()} />}
      {trace.isFetching && !t && <p className="text-sm text-slate-500">Searching…</p>}
      {t && (
        <>
          <p className="rounded-md bg-slate-50 p-3 text-sm text-slate-700">{t.note}</p>
          <Section title={`Platform actions (${t.platformAudit.length})`}>
            <Table caption="Platform audit rows" head={<><th className={th}>When</th><th className={th}>Action</th><th className={th}>Record</th><th className={th}>Outcome</th></>}>
              {t.platformAudit.length === 0 && <EmptyRow cols={4}>None.</EmptyRow>}
              {t.platformAudit.map((a) => (
                <tr key={a.id}>
                  <td className={td}>{when(a.createdAt)}</td>
                  <td className={td}>{a.platformAction}</td>
                  <td className={td}>
                    {a.entityType}
                    {a.companyId && (
                      <>
                        {' · '}
                        <Link className="underline" to={`/tenants/${a.companyId}`}>
                          tenant
                        </Link>
                      </>
                    )}
                  </td>
                  <td className={td}>{a.outcome}</td>
                </tr>
              ))}
            </Table>
          </Section>
          <Section title={`Tenant audit rows (${t.tenantAudit.length})`}>
            <Table caption="Tenant audit rows" head={<><th className={th}>When</th><th className={th}>Action</th><th className={th}>Record</th></>}>
              {t.tenantAudit.length === 0 && <EmptyRow cols={3}>None.</EmptyRow>}
              {t.tenantAudit.map((a) => (
                <tr key={a.id}>
                  <td className={td}>{when(a.createdAt)}</td>
                  <td className={td}>{a.action}</td>
                  <td className={td}>
                    {a.entityType ?? '–'}
                    {a.companyId && (
                      <>
                        {' · '}
                        <Link className="underline" to={`/tenants/${a.companyId}`}>
                          tenant
                        </Link>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          </Section>
          <Section title={`Background work (${t.operations.length})`}>
            <Table caption="Background work started by the request" head={<><th className={th}>Queued</th><th className={th}>Job</th><th className={th}>Status</th><th className={thNum}>Attempts</th><th className={thNum}>Took</th></>}>
              {t.operations.length === 0 && <EmptyRow cols={5}>None.</EmptyRow>}
              {t.operations.map((o) => (
                <tr key={o.id}>
                  <td className={td}>{when(o.queuedAt)}</td>
                  <td className={td}>
                    <span className="font-mono text-xs">{o.queueName}</span> · {o.jobType}
                  </td>
                  <td className={td}>{o.status}</td>
                  <td className={tdNum}>{o.attempts}</td>
                  <td className={tdNum}>{o.durationMs === null ? '–' : `${o.durationMs} ms`}</td>
                </tr>
              ))}
            </Table>
          </Section>
          <Section title={`Job failures (${t.jobFailures.length})`}>
            <Table caption="Job failures under the request" head={<><th className={th}>When</th><th className={th}>Job</th><th className={th}>Error (redacted)</th></>}>
              {t.jobFailures.length === 0 && <EmptyRow cols={3}>None.</EmptyRow>}
              {t.jobFailures.map((f) => (
                <tr key={f.id}>
                  <td className={td}>{when(f.failedAt)}</td>
                  <td className={td}>
                    <span className="font-mono text-xs">{f.queue}</span> · {f.jobName}
                  </td>
                  <td className={`${td} text-slate-600`}>{f.errorMsg ?? '–'}</td>
                </tr>
              ))}
            </Table>
          </Section>
        </>
      )}
    </div>
  );
}
