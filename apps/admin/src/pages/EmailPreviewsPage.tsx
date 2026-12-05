import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, errorMessage, unwrap } from '@/lib/api';

/** `version`: a short fingerprint of the rendered design; it changes whenever the email's content or layout does. */
type EmailSummary = { id: string; label: string; kind: string; subject: string; version?: string };
type EmailRendered = EmailSummary & { text: string; html: string };
type SendResult = { to: string; sent: number; failed: string[] };

/** Every email the product sends, with sample data: look at one here, or send them all to your inbox. */
export function EmailPreviewsPage() {
  const [selected, setSelected] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);
  const list = useQuery({
    queryKey: ['email-previews'],
    queryFn: async () => unwrap<EmailSummary[]>((await api.get('/platform/email-previews')).data),
    retry: false,
  });
  const current = useQuery({
    queryKey: ['email-preview', selected],
    enabled: !!selected,
    queryFn: async () => unwrap<EmailRendered>((await api.get(`/platform/email-previews/${encodeURIComponent(selected!)}`)).data),
    retry: false,
  });
  const send = useMutation({
    mutationFn: async () => unwrap<SendResult>((await api.post('/platform/email-previews/send', {})).data),
  });

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Email designs</h1>
          <p className="text-sm text-slate-600">Every email the product sends, with sample data. Nothing here uses a workspace's data.</p>
        </div>
        <button
          type="button"
          onClick={() => send.mutate()}
          disabled={send.isPending}
          className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {send.isPending ? 'Sending…' : 'Send all to me'}
        </button>
      </div>
      {send.isSuccess && (
        <p role="status" className="text-sm">
          Sent {send.data.sent} emails to {send.data.to}.{send.data.failed.length ? ` Failed: ${send.data.failed.join(', ')}.` : ''}
        </p>
      )}
      {send.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(send.error)}</p>}
      {list.isLoading && <p>Loading…</p>}
      {list.isError && <p role="alert">{errorMessage(list.error)}</p>}
      {list.data && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
          <ul className="max-h-[70vh] space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2 text-sm">
            {list.data.map((email) => (
              <li key={email.id}>
                <button
                  type="button"
                  onClick={() => setSelected(email.id)}
                  aria-current={selected === email.id}
                  className={`w-full rounded-md px-2 py-1.5 text-left hover:bg-slate-100 ${selected === email.id ? 'bg-slate-100 font-medium' : ''}`}
                >
                  <span className="mr-2 inline-block w-20 text-xs uppercase text-slate-500">{email.kind}</span>
                  {email.label}
                </button>
              </li>
            ))}
          </ul>
          <div className="min-w-0 space-y-2">
            {!selected && <p className="text-sm text-slate-600">Pick an email to see it.</p>}
            {current.isError && <p role="alert">{errorMessage(current.error)}</p>}
            {current.data && (
              <>
                <p className="text-sm"><span className="text-slate-500">Subject:</span> {current.data.subject}</p>
                {current.data.version && (
                  <p className="text-xs text-slate-500">
                    Design version <span className="font-mono">{current.data.version}</span> (changes whenever this email&apos;s wording or layout changes)
                  </p>
                )}
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={showText} onChange={(event) => setShowText(event.target.checked)} /> Show the plain-text part
                </label>
                {showText ? (
                  <pre className="whitespace-pre-wrap rounded-lg border border-slate-200 p-3 text-sm">{current.data.text}</pre>
                ) : (
                  <iframe title={`Preview: ${current.data.label}`} sandbox="" srcDoc={current.data.html} className="h-[70vh] w-full rounded-lg border border-slate-200 bg-white" />
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
