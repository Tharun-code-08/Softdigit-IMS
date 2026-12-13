import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AiBudgetsDialog, EmergencyStopDialog } from '@/components/AiControlsDialogs';
import { FreeAnswersCard } from '@/components/FreeAnswersCard';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatTile } from '@/components/ui/StatTile';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { AI_RANGES, aiApi, compact, ms, pct, PURPOSE_LABEL, TENANT_MODE_LABEL, type AiPurpose, type AiRange, type AiReport, type Budget, type ControlsView } from '@/lib/ai-api';
import { usd } from '@/lib/overview-api';

const PURPOSE_COLOUR: Record<AiPurpose, string> = { ASSISTANT: 'bg-sky-600', WHATSAPP: 'bg-emerald-500', SUPPORT: 'bg-amber-500' };
const PURPOSES: AiPurpose[] = ['ASSISTANT', 'WHATSAPP', 'SUPPORT'];
const BUDGET_LABEL: Record<Budget['scope'], string> = { global: 'All AI', assistant: 'Tenant assistant', support: 'Support bot' };
const th = 'px-3 py-2 font-medium';
const thNum = 'px-3 py-2 text-right font-medium';
const td = 'px-3 py-1.5';
const tdNum = 'px-3 py-1.5 text-right tabular-nums';
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

function Section({ title, description, children, actions }: { title: string; description?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {description && <p className="text-xs text-slate-500">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Table({ caption, head, children }: { caption: string; head: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-slate-50 text-xs text-slate-500">
          <tr>{head}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Empty({ cols, children }: { cols: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={cols} className="px-3 py-3 text-slate-500">
        {children}
      </td>
    </tr>
  );
}

/** A budget meter with the 70 and 85 percent alert marks. The figures are in text; the bar only repeats them. */
function BudgetMeter({ budget, envNote }: { budget: Budget; envNote?: string }) {
  const p = budget.percent ?? 0;
  const tone = p >= 100 ? 'bg-red-600' : p >= 85 ? 'bg-orange-500' : p >= 70 ? 'bg-amber-400' : 'bg-emerald-500';
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{BUDGET_LABEL[budget.scope]}</p>
        {budget.percent !== null && p >= 100 && <StatusBadge status="REACHED" tone="danger" label="budget reached" />}
      </div>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{usd(budget.spentMicros)}</p>
      {budget.capMicros === null ? (
        <p className="mt-1 text-xs text-slate-500">No cap set.</p>
      ) : (
        <>
          <p className="mt-1 text-xs text-slate-600">
            of {usd(budget.capMicros)} · {pct(budget.percent)} used · {usd(budget.remainingMicros ?? 0)} left
          </p>
          <div aria-hidden="true" className="relative mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
            <div className={`h-full ${tone}`} style={{ width: `${Math.min(100, p)}%` }} />
            <span className="absolute inset-y-0 left-[70%] w-px bg-slate-400" />
            <span className="absolute inset-y-0 left-[85%] w-px bg-slate-400" />
          </div>
          {envNote && <p className="mt-1 text-xs text-slate-500">{envNote}</p>}
        </>
      )}
    </div>
  );
}

function DailyBars({ days }: { days: AiReport['daily'] }) {
  const max = Math.max(1, ...days.map((d) => PURPOSES.reduce((s, p) => s + d.byPurpose[p], 0)));
  return (
    // Decorative: the table below has the same figures for screen readers.
    <div aria-hidden="true" className="flex h-32 items-end gap-px rounded-md border border-slate-200 bg-white p-3">
      {days.map((d) => {
        const total = PURPOSES.reduce((s, p) => s + d.byPurpose[p], 0);
        return (
          <div key={d.date} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${dayLabel(d.date)}: ${usd(total)}`}>
            <div className="flex flex-col-reverse overflow-hidden rounded-t" style={{ height: `${(total / max) * 100}%` }}>
              {PURPOSES.map((p) => (
                <div key={p} className={PURPOSE_COLOUR[p]} style={{ flexGrow: d.byPurpose[p], minHeight: d.byPurpose[p] ? 1 : 0 }} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Legend() {
  return (
    <p className="flex flex-wrap gap-3 text-xs text-slate-600">
      {PURPOSES.map((p) => (
        <span key={p}>
          <span className={`mr-1 inline-block h-2 w-2 rounded-sm ${PURPOSE_COLOUR[p]}`} aria-hidden="true" />
          {PURPOSE_LABEL[p]}
        </span>
      ))}
    </p>
  );
}

function ControlsBanner({ view, onResume }: { view: ControlsView; onResume: () => void }) {
  const c = view.controls;
  const stopped = [c.assistantStopped && 'the tenant assistant', c.supportStopped && 'the support bot'].filter(Boolean);
  return (
    <>
      {stopped.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          <p>
            <strong>Emergency stop is on</strong> for {stopped.join(' and ')}.{c.supportStopped && ' Support chats go straight to a person.'}
            {view.updatedBy && ` Set by ${view.updatedBy}`}
            {view.updatedAt && ` on ${new Date(view.updatedAt).toLocaleString()}`}.
          </p>
          <button type="button" className={buttonClass('secondary', 'sm')} onClick={onResume}>
            Resume AI…
          </button>
        </div>
      )}
      {c.preferBackup && (
        <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {view.providers.backupActive ? `Turns are answered by the backup provider (${view.providers.backup}) first.` : 'Prefer backup is on, but no backup provider is set up on the server, so it has no effect.'}
        </p>
      )}
      {view.providers.circuit.open && (
        <p role="alert" className="rounded-md border border-orange-300 bg-orange-50 p-3 text-sm text-orange-900">
          The AI provider is failing on this server ({view.providers.circuit.consecutiveFailures} failures in a row). The assistant shows a soft failure and support chats go to a person until it recovers.
        </p>
      )}
    </>
  );
}

/**
 * AI Command Center: what AI costs and how well it works, across every tenant; budgets and alerts; and the controls
 * (emergency stop, budgets, backup provider). Every figure is an aggregate: no message, prompt or reply is shown,
 * because none is sent to this page. Costs are estimates from the pricing table, not provider invoices.
 */
export function AiCommandCenterPage() {
  const [days, setDays] = useState<AiRange>(30);
  const [dialog, setDialog] = useState<'budgets' | 'stop' | null>(null);
  const report = useQuery({ queryKey: ['ai-report', days], queryFn: () => aiApi.report(days), refetchInterval: 60_000 });
  const controls = useQuery({ queryKey: ['ai-controls'], queryFn: aiApi.controls, refetchInterval: 60_000 });
  const r = report.data;
  const v = controls.data;
  const stopped = Boolean(v && (v.controls.assistantStopped || v.controls.supportStopped));
  const feedbackFor = (promptVersion: string | null, model: string) => r?.feedback.find((f) => f.promptVersion === promptVersion && f.model === model);

  return (
    <section className="space-y-6">
      <PageHeader
        title="AI Command Center"
        description="Cost, quality and budgets for every AI purpose across all tenants. Costs are estimated from the pricing table below. Message text is never shown here."
        actions={
          <>
            <label className="text-sm">
              <span className="sr-only">Range</span>
              <select value={days} onChange={(e) => setDays(Number(e.target.value) as AiRange)} className="rounded-md border border-slate-300 bg-white px-2 py-1.5">
                {AI_RANGES.map((d) => (
                  <option key={d} value={d}>
                    Last {d} days
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className={buttonClass('secondary', 'sm')} disabled={!v} onClick={() => setDialog('budgets')}>
              Budgets & controls…
            </button>
            <button type="button" className={buttonClass(stopped ? 'secondary' : 'danger', 'sm')} disabled={!v} onClick={() => setDialog('stop')}>
              {stopped ? 'Resume AI…' : 'Emergency stop…'}
            </button>
          </>
        }
      />

      {controls.isError && <InlineError error={controls.error} onRetry={() => controls.refetch()} />}
      {v && <ControlsBanner view={v} onResume={() => setDialog('stop')} />}

      {report.isError ? (
        <InlineError error={report.error} onRetry={() => report.refetch()} />
      ) : !r ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading AI usage">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : (
        <>
          <Section title={`Budgets, ${new Date(`${r.budgets.month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })}`} description="Calendar month in India time. Alerts go to platform admins at 70, 85 and 100 percent.">
            <div className="grid gap-3 sm:grid-cols-3">
              {r.budgets.scopes.map((b) => (
                <BudgetMeter key={b.scope} budget={b} envNote={b.source === 'env' ? 'Server default (SUPPORT_AI_MONTHLY_CAP_CENTS).' : undefined} />
              ))}
            </div>
            {r.budgets.tenants.length > 0 && (
              <Table
                caption="Tenants with a platform cap"
                head={
                  <>
                    <th scope="col" className={th}>Tenant with a cap</th>
                    <th scope="col" className={thNum}>Spent</th>
                    <th scope="col" className={thNum}>Cap</th>
                    <th scope="col" className={thNum}>Used</th>
                  </>
                }
              >
                {r.budgets.tenants.map((t) => (
                  <tr key={t.companyId} className="border-t border-slate-100">
                    <th scope="row" className={`${td} font-normal`}>
                      <Link to={`/tenants/${t.companyId}/ai-allowance`} className="font-medium text-slate-900 hover:underline">
                        {t.companyName}
                      </Link>
                    </th>
                    <td className={tdNum}>{usd(t.spentMicros)}</td>
                    <td className={tdNum}>{usd(t.capMicros)}</td>
                    <td className={`${tdNum} ${t.percent >= 100 ? 'font-medium text-red-700' : ''}`}>{pct(t.percent)}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Section>

          <Section title={`Last ${r.range.days} days`} description={`Read ${new Date(r.generatedAt).toLocaleString()}. Refreshes every minute.`}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile
                label="Estimated cost"
                value={usd(r.totals.costMicros)}
                hint={r.totals.estimatedCalls ? `${r.totals.estimatedCalls} calls priced at the dearest rate (no price or no usage figures): ${usd(r.totals.estimatedCostMicros)}` : 'From the pricing table'}
              />
              <StatTile label="Questions answered" value={r.quality.turns.toLocaleString()} hint={`${r.totals.calls.toLocaleString()} provider calls`} />
              <StatTile
                label="Photos read"
                value={r.totals.photosRead.toLocaleString()}
                hint={r.totals.photosRead ? `${usd(r.totals.photoCostMicros)} in all, about ${usd(Math.round(r.totals.photoCostMicros / r.totals.photosRead))} a photo` : 'No photos read yet'}
              />
              <StatTile label="Tokens" value={`${compact(r.totals.inputTokens + r.totals.cacheReadTokens + r.totals.cacheWriteTokens)} in`} hint={`${compact(r.totals.outputTokens)} out`} />
              <StatTile label="Cache hit rate" value={pct(r.totals.cacheHitRate)} hint="Prompt tokens read from the provider's cache" />
              <StatTile label="Error rate" value={pct(r.quality.errorRate)} hint={`${r.quality.failed} failed of ${r.quality.turns}`} />
              <StatTile label="Timeout rate" value={pct(r.quality.timeoutRate)} hint={`${r.quality.timedOut} timed out`} />
              <StatTile label="Latency, 95th percentile" value={ms(r.quality.latencyMs?.p95)} hint={r.quality.latencyMs ? `Median ${ms(r.quality.latencyMs.p50)}, ${r.quality.latencyMs.measured} timed` : 'No timed questions'} />
              <StatTile label="Answered by the backup" value={r.quality.failoverTurns.toLocaleString()} hint="The main provider failed first" />
            </div>
          </Section>

          <FreeAnswersCard days={days} />

          <Section title="Cost by day" description="UTC days.">
            <DailyBars days={r.daily} />
            <Legend />
            <details className="rounded-md border border-slate-200 bg-white">
              <summary className="cursor-pointer px-3 py-2 text-sm text-slate-700">Daily figures</summary>
              <Table
                caption="Cost and quality by day"
                head={
                  <>
                    <th scope="col" className={th}>Day</th>
                    {PURPOSES.map((p) => (
                      <th key={p} scope="col" className={thNum}>{PURPOSE_LABEL[p]}</th>
                    ))}
                    <th scope="col" className={thNum}>Questions</th>
                    <th scope="col" className={thNum}>Failed</th>
                    <th scope="col" className={thNum}>Timed out</th>
                    <th scope="col" className={thNum}>Avg latency</th>
                  </>
                }
              >
                {[...r.daily].reverse().map((d) => (
                  <tr key={d.date} className="border-t border-slate-100">
                    <th scope="row" className={`${td} whitespace-nowrap font-normal text-slate-700`}>{dayLabel(d.date)}</th>
                    {PURPOSES.map((p) => (
                      <td key={p} className={tdNum}>{d.byPurpose[p] ? usd(d.byPurpose[p]) : '—'}</td>
                    ))}
                    <td className={tdNum}>{d.turns}</td>
                    <td className={`${tdNum} ${d.failed ? 'text-red-700' : ''}`}>{d.failed}</td>
                    <td className={tdNum}>{d.timedOut}</td>
                    <td className={tdNum}>{ms(d.avgLatencyMs)}</td>
                  </tr>
                ))}
              </Table>
            </details>
          </Section>

          <Section title="By purpose" description="Support is SoftDigit's cost and never counts against a tenant's allowance.">
            <Table
              caption="Cost and quality by purpose"
              head={
                <>
                  <th scope="col" className={th}>Purpose</th>
                  <th scope="col" className={thNum}>Cost</th>
                  <th scope="col" className={thNum}>Calls</th>
                  <th scope="col" className={thNum}>Questions</th>
                  <th scope="col" className={thNum}>Error rate</th>
                  <th scope="col" className={thNum}>Timeout rate</th>
                  <th scope="col" className={thNum}>p95 latency</th>
                </>
              }
            >
              {PURPOSES.map((p) => {
                const cost = r.byPurpose.find((x) => x.purpose === p);
                const q = r.quality.byPurpose.find((x) => x.purpose === p);
                return (
                  <tr key={p} className="border-t border-slate-100">
                    <th scope="row" className={`${td} font-normal`}>
                      <span className={`mr-2 inline-block h-2 w-2 rounded-sm ${PURPOSE_COLOUR[p]}`} aria-hidden="true" />
                      {PURPOSE_LABEL[p]}
                    </th>
                    <td className={tdNum}>{usd(cost?.costMicros ?? 0)}</td>
                    <td className={tdNum}>{(cost?.calls ?? 0).toLocaleString()}</td>
                    <td className={tdNum}>{(q?.turns ?? 0).toLocaleString()}</td>
                    <td className={tdNum}>{pct(q?.errorRate)}</td>
                    <td className={tdNum}>{pct(q?.timeoutRate)}</td>
                    <td className={tdNum}>{ms(q?.latencyMs?.p95)}</td>
                  </tr>
                );
              })}
            </Table>
          </Section>

          <div className="grid gap-6 xl:grid-cols-2">
            <Section title="Top 10 tenants" description="By estimated cost in the range.">
              <Table
                caption="Top tenants by AI cost"
                head={
                  <>
                    <th scope="col" className={th}>Tenant</th>
                    <th scope="col" className={thNum}>Cost</th>
                    <th scope="col" className={thNum}>Calls</th>
                    <th scope="col" className={thNum}>Tokens</th>
                  </>
                }
              >
                {r.topCompanies.length === 0 && <Empty cols={4}>No AI use in this range.</Empty>}
                {r.topCompanies.map((c) => (
                  <tr key={c.companyId} className="border-t border-slate-100">
                    <th scope="row" className={`${td} font-normal`}>
                      <Link to={`/tenants/${c.companyId}/ai-allowance`} className="font-medium text-slate-900 hover:underline">
                        {c.companyName ?? c.companyId}
                      </Link>
                      {c.companyCode && <div className="text-xs text-slate-500">{c.companyCode}</div>}
                    </th>
                    <td className={tdNum}>{usd(c.costMicros)}</td>
                    <td className={tdNum}>{c.calls.toLocaleString()}</td>
                    <td className={tdNum}>{compact(c.inputTokens + c.outputTokens + c.cacheReadTokens + c.cacheWriteTokens)}</td>
                  </tr>
                ))}
              </Table>
            </Section>
            <Section title="Notes chat could not handle" description="Photos of papers the assistant read but can make nothing from, in this range.">
              <Table
                caption="Notes chat could not handle"
                head={
                  <>
                    <th scope="col" className={th}>Kind of note</th>
                    <th scope="col" className={thNum}>Photos</th>
                    <th scope="col" className={thNum}>Companies</th>
                  </>
                }
              >
                {(r.unhandledNotes ?? []).map((n) => (
                  <tr key={n.kind} className="border-t border-slate-100">
                    <td className={`${td} capitalize`}>{n.label}</td>
                    <td className={tdNum}>{n.photos.toLocaleString()}</td>
                    <td className={tdNum}>{n.companies.toLocaleString()}</td>
                  </tr>
                ))}
                {!r.unhandledNotes?.length && <Empty cols={3}>Nothing so far: every note sent could be acted on.</Empty>}
              </Table>
            </Section>

            <Section title="By model and provider">
              <Table
                caption="Cost by model"
                head={
                  <>
                    <th scope="col" className={th}>Model</th>
                    <th scope="col" className={thNum}>Cost</th>
                    <th scope="col" className={thNum}>Calls</th>
                  </>
                }
              >
                {r.byModel.length === 0 && <Empty cols={3}>No AI use in this range.</Empty>}
                {r.byModel.map((m) => (
                  <tr key={m.model} className="border-t border-slate-100">
                    <th scope="row" className={`${td} break-all font-mono text-xs font-normal`}>{m.model}</th>
                    <td className={tdNum}>{usd(m.costMicros)}</td>
                    <td className={tdNum}>{m.calls.toLocaleString()}</td>
                  </tr>
                ))}
              </Table>
              <Table
                caption="Cost by provider"
                head={
                  <>
                    <th scope="col" className={th}>Provider</th>
                    <th scope="col" className={thNum}>Cost</th>
                    <th scope="col" className={thNum}>Calls</th>
                  </>
                }
              >
                {r.byProvider.map((p) => (
                  <tr key={p.provider} className="border-t border-slate-100">
                    <th scope="row" className={`${td} font-normal`}>{p.provider}</th>
                    <td className={tdNum}>{usd(p.costMicros)}</td>
                    <td className={tdNum}>{p.calls.toLocaleString()}</td>
                  </tr>
                ))}
              </Table>
            </Section>
          </div>

          <Section title="Prompt and model versions" description="Each version's errors and, for the in-app assistant, people's thumbs up or down. Compare a new version with the one before it.">
            <Table
              caption="Quality by prompt and model version"
              head={
                <>
                  <th scope="col" className={th}>Purpose</th>
                  <th scope="col" className={th}>Prompt version</th>
                  <th scope="col" className={th}>Model</th>
                  <th scope="col" className={thNum}>Questions</th>
                  <th scope="col" className={thNum}>Error rate</th>
                  <th scope="col" className={thNum}>Feedback</th>
                  <th scope="col" className={thNum}>Cost</th>
                </>
              }
            >
              {r.versions.length === 0 && <Empty cols={7}>No AI use in this range.</Empty>}
              {r.versions.map((ver) => {
                const f = ver.purpose === 'ASSISTANT' ? feedbackFor(ver.promptVersion, ver.model) : undefined;
                return (
                  <tr key={`${ver.purpose}-${ver.promptVersion}-${ver.model}`} className="border-t border-slate-100">
                    <td className={td}>{PURPOSE_LABEL[ver.purpose]}</td>
                    <td className={`${td} font-mono text-xs`}>{ver.promptVersion ?? '—'}</td>
                    <td className={`${td} break-all font-mono text-xs`}>{ver.model}</td>
                    <td className={tdNum}>{ver.turns.toLocaleString()}</td>
                    <td className={tdNum}>{pct(ver.errorRate)}</td>
                    <td className={tdNum}>{f ? `${pct(f.positiveRate)} up of ${f.total}` : '—'}</td>
                    <td className={tdNum}>{usd(ver.costMicros)}</td>
                  </tr>
                );
              })}
            </Table>
            <p className="text-xs text-slate-500">
              Read each comment in <Link to="/assistant-feedback" className="underline">Assistant feedback</Link>.
            </p>
          </Section>
        </>
      )}

      {v && (
        <>
          <Section title="Tenants with their own AI setting" description="Switched off, reduced or capped by SoftDigit. Change one from the tenant's AI allowance page.">
            <Table
              caption="Tenant AI settings"
              head={
                <>
                  <th scope="col" className={th}>Tenant</th>
                  <th scope="col" className={th}>Service</th>
                  <th scope="col" className={thNum}>Monthly cap</th>
                  <th scope="col" className={th}>Changed</th>
                </>
              }
            >
              {v.tenants.length === 0 && <Empty cols={4}>Every tenant runs normally, with no platform cap.</Empty>}
              {v.tenants.map((t) => (
                <tr key={t.companyId} className="border-t border-slate-100">
                  <th scope="row" className={`${td} font-normal`}>
                    <Link to={`/tenants/${t.companyId}/ai-allowance`} className="font-medium text-slate-900 hover:underline">
                      {t.companyName ?? t.companyId}
                    </Link>
                  </th>
                  <td className={td}>
                    <StatusBadge status={t.mode.toUpperCase()} tone={t.mode === 'paused' ? 'danger' : t.mode === 'reduced' ? 'warning' : 'neutral'} label={TENANT_MODE_LABEL[t.mode].toLowerCase()} />
                  </td>
                  <td className={tdNum}>{t.monthlyCostCentsLimit === null ? '—' : `${usd(t.monthlyCostCentsLimit * 10_000)}${t.percent !== null ? ` (${pct(t.percent)} used)` : ''}`}</td>
                  <td className={`${td} whitespace-nowrap text-slate-600`}>
                    {new Date(t.updatedAt).toLocaleDateString()}
                    {t.updatedBy && ` · ${t.updatedBy}`}
                  </td>
                </tr>
              ))}
            </Table>
          </Section>

          <Section title="Providers and pricing" description="Provider keys stay on the server and are never shown or sent to the browser.">
            <dl className="grid gap-x-6 gap-y-2 rounded-md border border-slate-200 bg-white p-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-slate-500">Main provider</dt>
                <dd className="text-slate-900">
                  {v.providers.main}
                  {v.providers.mainModel && <span className="ml-1 font-mono text-xs text-slate-600">{v.providers.mainModel}</span>}
                  {!v.providers.configured && <span className="ml-1 text-red-700">(no key)</span>}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Backup provider</dt>
                <dd className="text-slate-900">
                  {v.providers.backupActive ? (
                    <>
                      {v.providers.backup}
                      {v.providers.backupModel && <span className="ml-1 font-mono text-xs text-slate-600">{v.providers.backupModel}</span>}
                    </>
                  ) : (
                    'None set up'
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Provider health (this server)</dt>
                <dd className="text-slate-900">
                  {v.providers.circuit.open ? 'Failing' : 'Working'} · {v.providers.circuit.totalSuccesses.toLocaleString()} ok, {v.providers.circuit.totalFailures.toLocaleString()} failed since start
                </dd>
              </div>
            </dl>
            <p className="text-xs text-slate-600">
              Pricing table version <span className="font-mono">{v.pricing.version}</span>, rates last checked against the providers&apos; price pages on {v.pricing.checkedOn}. Rates
              marked override come from AI_MODEL_PRICES on the server. A model with no price is not used.
            </p>
            <details className="rounded-md border border-slate-200 bg-white">
              <summary className="cursor-pointer px-3 py-2 text-sm text-slate-700">Rates, US dollars per million tokens</summary>
              <Table
                caption="Model rates"
                head={
                  <>
                    <th scope="col" className={th}>Model</th>
                    <th scope="col" className={thNum}>Input</th>
                    <th scope="col" className={thNum}>Output</th>
                    <th scope="col" className={thNum}>Cache read</th>
                    <th scope="col" className={thNum}>Cache write</th>
                    <th scope="col" className={th}>Source</th>
                  </>
                }
              >
                {v.pricing.models.map((m) => (
                  <tr key={m.model} className="border-t border-slate-100">
                    <th scope="row" className={`${td} break-all font-mono text-xs font-normal`}>{m.model}</th>
                    <td className={tdNum}>{usd(m.price.input)}</td>
                    <td className={tdNum}>{usd(m.price.output)}</td>
                    <td className={tdNum}>{usd(m.price.cacheRead)}</td>
                    <td className={tdNum}>{usd(m.price.cacheWrite5m)}</td>
                    <td className={td}>{m.source === 'override' ? 'override' : 'built in'}</td>
                  </tr>
                ))}
              </Table>
            </details>
            {r && r.pricing.rowsByPricingVersion.some((p) => p.pricingVersion !== r.pricing.version) && (
              <p className="text-xs text-slate-500">
                Some calls in this range were priced with an older table or before prices were recorded:{' '}
                {r.pricing.rowsByPricingVersion
                  .filter((p) => p.pricingVersion !== r.pricing.version)
                  .map((p) => `${p.pricingVersion ?? 'no version'} (${p.calls.toLocaleString()} calls, ${usd(p.costMicros)})`)
                  .join('; ')}
                .
              </p>
            )}
          </Section>
        </>
      )}

      {dialog === 'budgets' && v && <AiBudgetsDialog controls={v.controls} supportEnvMicros={v.supportCap.source === 'env' ? v.supportCap.capMicros : null} onClose={() => setDialog(null)} />}
      {dialog === 'stop' && v && <EmergencyStopDialog controls={v.controls} onClose={() => setDialog(null)} />}
    </section>
  );
}
