import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ReasonedAction, Section } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { monitoringApi, type ChannelResult, type PagerSettings } from '@/lib/monitoring-api';

const lines = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

/**
 * Who is paged for a critical alert (release 12). A critical alert nobody has acknowledged pages these contacts at
 * once and again every few minutes until someone acknowledges it; nothing is paged during platform-wide maintenance.
 */
export function OnCallSection() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ops', 'pager'], queryFn: monitoringApi.pager });
  const [draft, setDraft] = useState<{ emails: string; numbers: string; repeat: string } | null>(null);
  const [saving, setSaving] = useState<PagerSettings | null>(null);
  const [results, setResults] = useState<ChannelResult[] | null>(null);
  const test = useMutation({ mutationFn: monitoringApi.testPager, onSuccess: (r) => setResults(r.results) });
  const v = q.data;
  const form = draft ?? (v ? { emails: v.settings.emails.join('\n'), numbers: v.settings.whatsappNumbers.join('\n'), repeat: String(v.settings.repeatMinutes) } : null);

  return (
    <Section title="On call" description="Critical alerts page these contacts at once, then again until someone acknowledges. Quiet during platform-wide maintenance. Text messages stay off.">
      {q.isError && <InlineError error={q.error} onRetry={() => void q.refetch()} />}
      {v && form && (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            Email: {v.channels.email.ready ? 'ready' : 'not set up'}. WhatsApp: {v.channels.whatsapp.ready ? `ready (template ${v.channels.whatsapp.template})` : (v.channels.whatsapp.why ?? 'not ready')}
          </p>
          <form
            className="grid gap-3 md:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              setSaving({ emails: lines(form.emails), whatsappNumbers: lines(form.numbers), repeatMinutes: Number(form.repeat) });
            }}
          >
            <label className="text-sm">
              Email addresses (one a line, up to 5)
              <textarea rows={3} value={form.emails} onChange={(e) => setDraft({ ...form, emails: e.target.value })} className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-1" />
            </label>
            <label className="text-sm">
              WhatsApp numbers, like +919876543210
              <textarea rows={3} value={form.numbers} onChange={(e) => setDraft({ ...form, numbers: e.target.value })} className="mt-1 block w-full rounded-md border border-slate-300 px-2 py-1" />
            </label>
            <label className="text-sm">
              Repeat every (minutes)
              <input inputMode="numeric" value={form.repeat} onChange={(e) => setDraft({ ...form, repeat: e.target.value })} className="mt-1 block w-24 rounded-md border border-slate-300 px-2 py-1 text-right" />
            </label>
            <div className="flex flex-wrap gap-2 md:col-span-3">
              <button type="submit" disabled={!draft} className={buttonClass('primary')}>
                Save…
              </button>
              <button type="button" disabled={test.isPending || (!v.settings.emails.length && !v.settings.whatsappNumbers.length)} onClick={() => test.mutate()} className={buttonClass('secondary')}>
                {test.isPending ? 'Sending…' : 'Send a test page'}
              </button>
            </div>
          </form>
          {test.isError && <InlineError error={test.error} />}
          {results && (
            <ul className="text-sm">
              {results.map((r) => (
                <li key={`${r.channel}:${r.to}`} className={r.ok ? 'text-emerald-700' : 'text-red-700'}>
                  {r.channel === 'email' ? 'Email' : 'WhatsApp'} to {r.to}: {r.ok ? 'sent' : `not sent (${r.error})`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {saving && (
        <ReasonedAction
          title="Save the on-call contacts?"
          confirmLabel="Save"
          run={(reason, requestId) => monitoringApi.setPager({ ...saving, reason, requestId })}
          onDone={(next) => {
            qc.setQueryData(['ops', 'pager'], next);
            setSaving(null);
            setDraft(null);
          }}
          onCancel={() => setSaving(null)}
        >
          <p className="text-sm text-slate-700">
            {saving.emails.length} email {saving.emails.length === 1 ? 'address' : 'addresses'}, {saving.whatsappNumbers.length} WhatsApp {saving.whatsappNumbers.length === 1 ? 'number' : 'numbers'}, repeat every {saving.repeatMinutes} minutes.
          </p>
        </ReasonedAction>
      )}
    </Section>
  );
}
