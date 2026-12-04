import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage, unwrap } from '@/lib/api';

type Split = { up: number; down: number };
export type FeedbackSummary = {
  from: string;
  to: string;
  totals: Split;
  daily: Array<{ date: string } & Split>;
  reasons: Array<{ reason: 'wrong_numbers' | 'didnt_answer' | 'too_long' | 'other'; count: number }>;
  byModel: Array<{ model: string } & Split>;
  byPrompt: Array<{ promptVersion: string } & Split>;
};

const RANGES = [7, 30, 90] as const;
const REASON_LABEL: Record<FeedbackSummary['reasons'][number]['reason'], string> = {
  wrong_numbers: 'Wrong numbers',
  didnt_answer: "Didn't answer the question",
  too_long: 'Too long',
  other: 'Something else',
};
/** Series colours: checked for colour-blind separation; orange is light on white, so every figure is also in text. */
const UP = '#257de0';
const DOWN = '#f47230';

/** A date in India time, as the API counts days. */
const istDate = (offsetDays = 0) => new Date(Date.now() + 330 * 60_000 - offsetDays * 86_400_000).toISOString().slice(0, 10);
const dayLabel = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const helpfulRate = ({ up, down }: Split) => (up + down ? `${Math.round((up * 100) / (up + down))}%` : '–');

/**
 * Thumbs up and down on assistant replies across the platform. Counts only: the API returns no company, person or
 * reply text, so neither can this page.
 */
export function AssistantFeedbackPage() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const from = istDate(days - 1);
  const to = istDate();
  const query = useQuery({
    queryKey: ['assistant-feedback', from, to],
    queryFn: async () => unwrap<FeedbackSummary>((await api.get('/platform/assistant-feedback', { params: { from, to } })).data),
    retry: false,
  });

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Assistant feedback</h1>
          <p className="mt-1 text-sm text-slate-600">
            Thumbs up and down on assistant replies, across every company. Totals only: no company, person or reply text.
          </p>
        </div>
        <div role="group" aria-label="Period" className="inline-flex rounded-md border border-slate-300 p-0.5 text-sm">
          {RANGES.map((range) => (
            <button
              key={range}
              type="button"
              aria-pressed={days === range}
              onClick={() => setDays(range)}
              className={`rounded px-3 py-1 ${days === range ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
            >
              {range} days
            </button>
          ))}
        </div>
      </div>

      {query.isError && <p role="alert" className="text-red-700">{errorMessage(query.error)}</p>}
      {query.isPending && <p className="text-sm text-slate-600">Loading feedback…</p>}
      {query.data && <Summary data={query.data} />}
    </section>
  );
}

function Summary({ data }: { data: FeedbackSummary }) {
  const total = data.totals.up + data.totals.down;
  const downWithReason = data.reasons.reduce((sum, r) => sum + r.count, 0);
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Ratings" value={total.toLocaleString()} />
        <Stat label="Helpful" value={data.totals.up.toLocaleString()} swatch={UP} />
        <Stat label="Not helpful" value={data.totals.down.toLocaleString()} swatch={DOWN} />
        <Stat label="Helpful rate" value={helpfulRate(data.totals)} />
      </dl>

      {total === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-600">
          No ratings between {dayLabel(data.from)} and {dayLabel(data.to)}.
        </p>
      ) : (
        <>
          <DailyChart daily={data.daily} />
          <div className="grid gap-6 lg:grid-cols-3">
            <Panel title="Why replies did not help" note={`${downWithReason} of ${data.totals.down} gave a reason`}>
              <ReasonBars reasons={data.reasons} />
            </Panel>
            <Panel title="By model">
              <SplitTable rows={data.byModel.map((r) => ({ name: r.model, up: r.up, down: r.down }))} heading="Model" />
            </Panel>
            <Panel title="By prompt version">
              <SplitTable rows={data.byPrompt.map((r) => ({ name: r.promptVersion, up: r.up, down: r.down }))} heading="Prompt" />
            </Panel>
          </div>
        </>
      )}
    </>
  );
}

function Stat({ label, value, swatch }: { label: string; value: string; swatch?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <dt className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
        {swatch && <span className="h-2 w-2 rounded-full" style={{ background: swatch }} aria-hidden="true" />}
        {label}
      </dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</dd>
    </div>
  );
}

function Panel({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      {note && <p className="text-xs text-slate-600">{note}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Legend() {
  return (
    <div className="flex gap-4 text-xs text-slate-600">
      {[
        ['Helpful', UP],
        ['Not helpful', DOWN],
      ].map(([label, color]) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-sm" style={{ background: color }} aria-hidden="true" />
          {label}
        </span>
      ))}
    </div>
  );
}

/** Ratings per day, helpful below and not helpful on top; hover or focus a day for its numbers. */
function DailyChart({ daily }: { daily: FeedbackSummary['daily'] }) {
  const [active, setActive] = useState<string | null>(null);
  const max = Math.max(1, ...daily.map((d) => d.up + d.down));
  const shown = daily.find((d) => d.date === active);
  const HEIGHT = 160;
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Ratings per day</h2>
        <Legend />
      </div>
      <p className="mt-1 h-5 text-xs tabular-nums text-slate-600" aria-live="polite">
        {shown ? `${dayLabel(shown.date)}: ${shown.up} helpful, ${shown.down} not helpful` : `Most in a day: ${max}`}
      </p>
      <div className="mt-2 flex items-end gap-0.5 border-b border-slate-200" style={{ height: HEIGHT }} onMouseLeave={() => setActive(null)}>
        {daily.map((d) => {
          const upH = (d.up / max) * (HEIGHT - 4);
          const downH = (d.down / max) * (HEIGHT - 4);
          return (
            <button
              key={d.date}
              type="button"
              className="group flex h-full min-w-0 flex-1 flex-col justify-end rounded-sm focus-visible:outline-2 focus-visible:outline-slate-900"
              aria-label={`${dayLabel(d.date)}: ${d.up} helpful, ${d.down} not helpful`}
              onMouseEnter={() => setActive(d.date)}
              onFocus={() => setActive(d.date)}
              onBlur={() => setActive(null)}
            >
              <span className={`mx-auto flex w-full max-w-6 flex-col justify-end ${active && active !== d.date ? 'opacity-40' : ''}`}>
                {d.down > 0 && <span className="block rounded-t" style={{ height: downH, background: DOWN, marginBottom: d.up > 0 ? 2 : 0 }} />}
                {d.up > 0 && <span className={`block ${d.down > 0 ? '' : 'rounded-t'}`} style={{ height: upH, background: UP }} />}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-slate-500">
        <span>{dayLabel(daily[0].date)}</span>
        <span>{dayLabel(daily[daily.length - 1].date)}</span>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-slate-700">Show as a table</summary>
        <table className="mt-2 w-full text-left text-xs tabular-nums">
          <thead className="text-slate-600">
            <tr>
              <th className="py-1 font-medium">Day</th>
              <th className="py-1 text-right font-medium">Helpful</th>
              <th className="py-1 text-right font-medium">Not helpful</th>
            </tr>
          </thead>
          <tbody>
            {daily.map((d) => (
              <tr key={d.date} className="border-t border-slate-100">
                <td className="py-1">{dayLabel(d.date)}</td>
                <td className="py-1 text-right">{d.up}</td>
                <td className="py-1 text-right">{d.down}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

function ReasonBars({ reasons }: { reasons: FeedbackSummary['reasons'] }) {
  const max = Math.max(1, ...reasons.map((r) => r.count));
  return (
    <ul className="space-y-2.5">
      {reasons.map((r) => (
        <li key={r.reason} className="text-sm">
          <div className="flex justify-between gap-2">
            <span className="text-slate-700">{REASON_LABEL[r.reason]}</span>
            <span className="tabular-nums text-slate-900">{r.count}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-slate-100">
            <div className="h-1.5 rounded-full" style={{ width: `${(r.count / max) * 100}%`, background: DOWN }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function SplitTable({ rows, heading }: { rows: Array<{ name: string } & Split>; heading: string }) {
  if (!rows.length) return <p className="text-sm text-slate-600">None yet.</p>;
  return (
    <table className="w-full text-left text-sm tabular-nums">
      <thead className="text-xs text-slate-600">
        <tr>
          <th className="pb-1 font-medium">{heading}</th>
          <th className="pb-1 text-right font-medium">Helpful</th>
          <th className="pb-1 text-right font-medium">Not</th>
          <th className="pb-1 text-right font-medium">Rate</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name} className="border-t border-slate-100">
            <td className="max-w-[10rem] truncate py-1.5 font-mono text-xs" title={row.name}>{row.name}</td>
            <td className="py-1.5 text-right">{row.up}</td>
            <td className="py-1.5 text-right">{row.down}</td>
            <td className="py-1.5 text-right">{helpfulRate(row)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
