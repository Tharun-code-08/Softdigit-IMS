import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { InlineError } from '@/components/ui/InlineError';
import { supportApi } from '@/lib/support-api';
import { Select } from '@/components/ui/Select';

const REFRESH_MS = 60_000;
const WINDOWS = [7, 30, 90];

/**
 * The support operation's review numbers: how much the assistant finishes on its own, what its answers were judged
 * worth, how often resolved chats come back, and the team's wait. A small window answers "–" rather than a
 * confident-looking zero.
 */
export function SupportMetricsPage() {
  const [days, setDays] = useState(30);
  const metrics = useQuery({ queryKey: ['support', 'metrics', days], queryFn: () => supportApi.metrics(days), refetchInterval: REFRESH_MS });

  return (
    <section className="space-y-5">
      <PageHeader
        title="Support metrics"
        description="What the assistant finishes alone, what its answers were worth to the people who read them, and how fast the team moves."
        actions={
          <label className="text-sm">
            <span className="block text-xs font-medium text-slate-600">Window</span>
            <Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5">
              {WINDOWS.map((w) => (
                <option key={w} value={w}>
                  last {w} days
                </option>
              ))}
            </Select>
          </label>
        }
      />

      {metrics.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : metrics.error ? (
        <InlineError error={metrics.error} onRetry={() => void metrics.refetch()} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <MetricCard label="Open work" hint={`Chats that arrived in the last ${days} days`} value={metrics.data!.conversations} tone="neutral" />
          <MetricCard label="Hand-overs to a person" hint="Tickets the assistant opened (escalation rate)" value={metrics.data!.handovers} hintExtra={metrics.data!.escalationRate === null ? undefined : `${metrics.data!.escalationRate}% of chats`} tone={over(metrics.data!.escalationRate, 60) ? 'bad' : 'neutral'} />
          <MetricCard label="Resolved by the assistant" hint="Resolved without a person ever replying (bot resolution rate)" value={metrics.data!.botResolved} hintExtra={percent(metrics.data!.botResolutionRate, metrics.data!.resolved)} tone={good(metrics.data!.botResolutionRate) ? 'good' : 'neutral'} />
          <MetricCard label="Resolved chats" hint="Everything closed as resolved in the window" value={metrics.data!.resolved} tone="neutral" />
          <MetricCard label="Reopened" hint="Resolved chats the customer or team brought back" value={metrics.data!.reopens} tone={metrics.data!.reopens > metrics.data!.resolved / 10 ? 'bad' : 'neutral'} />
          <MetricCard
            label="Customer satisfaction"
            hint="1–5 ratings at resolution"
            value={metrics.data!.csat.average === null ? '–' : metrics.data!.csat.average.toFixed(1)}
            hintExtra={metrics.data!.csat.average === null ? `${metrics.data!.csat.count} ratings` : `${metrics.data!.csat.count} ratings`}
            tone={scoreTone(metrics.data!.csat.average)}
          />
          <MetricCard label="👍 / 👎 on replies" hint="The customer's quick judgement per assistant reply" value={metrics.data!.helpfulness.up > metrics.data!.helpfulness.down ? `${metrics.data!.helpfulness.up} / ${metrics.data!.helpfulness.down}` : `– / ${metrics.data!.helpfulness.down}`} hintExtra={balanceText(metrics.data!.helpfulness)} tone={metrics.data!.helpfulness.down > metrics.data!.helpfulness.up ? 'bad' : 'neutral'} />
          <MetricCard label="Wrong-answer reports" hint="Resolved where the agent judged the assistant's answer wrong" value={metrics.data!.wrongAnswerReports} tone={metrics.data!.wrongAnswerReports > 0 ? 'bad' : 'neutral'} />
          <MetricCard label="Assistant failures" hint="Turns the AI could not run (error and timeout rate)" value={metrics.data!.toolFailureRate === null ? '–' : `${metrics.data!.toolFailureRate}%`} tone={over(metrics.data!.toolFailureRate, 10) ? 'bad' : 'neutral'} />
          <MetricCard label="First response" hint="Median minutes from hand-over to a person's first reply" value={metrics.data!.firstResponseMedianMinutes === null ? '–' : `${metrics.data!.firstResponseMedianMinutes} min`} tone="neutral" />
          <MetricCard label="Time to resolution" hint="Median hours, with the waits on the customer excluded" value={metrics.data!.resolutionMedianHours === null ? '–' : `${metrics.data!.resolutionMedianHours} h`} tone="neutral" />
        </div>
      )}
    </section>
  );
}

function MetricCard({ label, value, hint, hintExtra, tone }: { label: string; value: number | string; hint: string; hintExtra?: string; tone: 'good' | 'bad' | 'neutral' }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={clsx('mt-1 text-3xl font-semibold', tone === 'good' && 'text-emerald-700', tone === 'bad' && 'text-red-700')}>{value}</p>
      <p className="mt-1 text-xs text-slate-500">{hintExtra ? `${hint}; ${hintExtra}` : hint}</p>
    </article>
  );
}

const percent = (rate: number | null, whole: number): string | undefined => (rate === null ? `across ${whole} resolved` : `${rate}% of ${whole}`);
const over = (rate: number | null, threshold: number): boolean => rate !== null && rate > threshold;
const good = (rate: number | null): boolean => rate !== null && rate >= 50;
const scoreTone = (average: number | null): 'good' | 'bad' | 'neutral' => (average === null ? 'neutral' : average >= 4 ? 'good' : average <= 2.5 ? 'bad' : 'neutral');
function balanceText(helpfulness: { up: number; down: number }): string | undefined {
  const total = helpfulness.up + helpfulness.down;
  if (total === 0) return 'no quick ratings yet';
  return `${Math.round((helpfulness.up / total) * 100)}% of ${total} quick ratings were 👍`;
}
