import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { assistantApi, type AssistantDraft, type AssistantFileReply, type AssistantTurn } from '@/api/assistant';
import { Button } from '@/components/ui/button';
import { Check, Loader2, Paperclip, RefreshCw, Send, Sparkles, X } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAssistantStore } from '@/lib/assistant-store';
import { cn } from '@/lib/cn';

export const ASSISTANT_SUGGESTIONS = [
  'Which products are low on stock?',
  'How are sales this week?',
  'How do I receive stock from a supplier?',
  'Which invoices are unpaid?',
];

/** Spreadsheets the panel accepts (the same as Data import), and photos and PDFs when the server reads them (AI-3). */
export const ATTACH_ACCEPT = '.csv,.xlsx,.xls';
export const DOCUMENT_ACCEPT = '.jpg,.jpeg,.png,.webp,.pdf';
const isSpreadsheet = (name: string) => /\.(csv|xlsx|xls)$/i.test(name);

const newKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `ai-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** **bold** inside a line, as text nodes only (never HTML). */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
  );
}

/** Draft summaries are written for WhatsApp (*bold*); the panel's formatting uses **bold**. */
export const fromWhatsApp = (text: string) => text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,:;!?]|$)/g, '$1**$2**');

/** The reply's light formatting: paragraphs, "- " bullet lists and **bold**. */
export function FormattedReply({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (!bullets.length) return;
    blocks.push(<ul key={`ul-${blocks.length}`} className="ml-4 list-disc space-y-0.5">{bullets.map((b, i) => <li key={i}>{inline(b)}</li>)}</ul>);
    bullets = [];
  };
  for (const line of text.split('\n')) {
    const bullet = line.match(/^\s*[-•*]\s+(.*)$/);
    if (bullet) {
      bullets.push(bullet[1]);
      continue;
    }
    flush();
    if (line.trim()) blocks.push(<p key={`p-${blocks.length}`}>{inline(line)}</p>);
  }
  flush();
  return <div className="space-y-1.5">{blocks}</div>;
}

/** A draft the assistant made, with Approve and Cancel: nothing changes until Approve is pressed. */
function DraftCard({ draft, busy, onApprove, onCancel }: { draft: AssistantDraft; busy: 'approve' | 'cancel' | null; onApprove: () => void; onCancel: () => void }) {
  return (
    <div className="rounded-2xl border border-primary/30 bg-primary/5 px-3 py-3" data-testid="ai-assistant-draft">
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-primary">Draft #{draft.taskNumber} · waiting for you</p>
      <FormattedReply text={fromWhatsApp(draft.summary)} />
      <div className="mt-3 flex gap-2">
        <Button type="button" size="sm" onClick={onApprove} disabled={busy !== null}>
          {busy === 'approve' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />}Approve
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={busy !== null}>
          {busy === 'cancel' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}Cancel
        </Button>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">Nothing is created until you approve. Ask in the chat to change it.</p>
    </div>
  );
}

/**
 * The AI assistant: a button in the bottom-right corner that opens a chat panel.
 * Questions go to the API as the signed-in user, so answers only use data that user
 * may see. It can draft changes (AI-1), shown as a card: nothing changes until the
 * user presses Approve, and the server re-checks their permission then.
 * A CSV or Excel file can be attached (AI-2): it is checked through Data import and
 * comes back as a card the same way. This works even when no AI provider is set up.
 */
export function AiAssistant() {
  const { open, setOpen, turns, add, clear } = useAssistantStore();
  const [draft, setDraft] = useState('');
  const [failed, setFailed] = useState<{ message: string; question: string } | null>(null);
  const [attaching, setAttaching] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const status = useQuery({ queryKey: ['assistant', 'status'], queryFn: assistantApi.status, enabled: open, staleTime: 5 * 60_000, retry: false });
  const unavailable = status.data?.available === false;
  const readsDocuments = status.data?.readsDocuments === true;
  const ask = useMutation({
    mutationFn: ({ question, history }: { question: string; history: AssistantTurn[] }) => assistantApi.ask(question, history),
  });
  const queryClient = useQueryClient();
  const pending = useQuery({ queryKey: ['assistant', 'draft'], queryFn: assistantApi.draft, enabled: open && !unavailable, retry: false });
  const decide = useMutation({
    mutationFn: ({ id, how }: { id: string; how: 'approve' | 'cancel' }) => (how === 'approve' ? assistantApi.approve(id) : assistantApi.cancel(id)),
    onSuccess: (decision) => {
      // The outcome joins the chat (unsigned: shown, never sent back as history); the card goes.
      add({ role: 'assistant', text: fromWhatsApp(decision.reply) });
      queryClient.setQueryData(['assistant', 'draft'], null);
    },
    onError: (err) => setFailed({ message: getApiErrorMessage(err, 'That did not go through. Try again.'), question: '' }),
  });
  const draftCard = pending.data && pending.data.status === 'WAITING_APPROVAL' ? pending.data : null;

  useEffect(() => {
    listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight });
  }, [turns.length, ask.isPending, open, attaching]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  async function send(question: string) {
    const text = question.trim();
    if (!text || ask.isPending) return;
    const history = useAssistantStore.getState().turns;
    setFailed(null);
    setDraft('');
    add({ role: 'user', text });
    try {
      const result = await ask.mutateAsync({ question: text, history });
      add({ role: 'assistant', text: result.reply, ...(result.sig ? { sig: result.sig } : {}) });
      if (result.draft !== undefined) queryClient.setQueryData(['assistant', 'draft'], result.draft);
    } catch (err) {
      setFailed({ message: getApiErrorMessage(err, 'The assistant could not answer. Check your connection and try again.'), question: text });
    }
  }

  /** An attached spreadsheet: what the user typed goes with it as a note ("these are my suppliers"). */
  async function attach(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = '';
    if (!file || attaching) return;
    const note = draft.trim().slice(0, 500);
    setDraft('');
    setFailed(null);
    setLink(null);
    add({ role: 'user', text: note ? `${note}\n(Attached ${file.name})` : `Attached ${file.name}` });
    setAttaching(file.name);
    try {
      const sent = await assistantApi.attachFile(file, note, newKey());
      if ('kind' in sent && sent.kind === 'document') {
        // A photo or PDF: the AI's answer joins the chat (signed answers can go back as history), with its card, if any.
        add({ role: 'assistant', text: sent.reply, ...(sent.sig ? { sig: sent.sig } : {}) });
        if (sent.draft !== undefined) queryClient.setQueryData(['assistant', 'draft'], sent.draft);
        return;
      }
      let result = sent as AssistantFileReply;
      // The server waits a while on each call; a big file can take a few.
      for (let i = 0; result.status === 'checking' && result.importId && i < 20; i += 1) result = await assistantApi.fileProgress(result.importId);
      if (result.status === 'draft' && result.draft) {
        queryClient.setQueryData(['assistant', 'draft'], result.draft);
        add({ role: 'assistant', text: `I checked ${file.name}. Press Approve on the card to add it, or Cancel.` });
      } else {
        add({ role: 'assistant', text: result.status === 'checking' ? `${file.name} is still being checked. You can follow it in Data import.` : result.reply });
      }
      setLink(result.link ?? (result.status === 'checking' && result.importId ? `/imports/${result.importId}` : null));
    } catch (err) {
      setFailed({ message: getApiErrorMessage(err, 'The file could not be sent. Check your connection and try again.'), question: '' });
    } finally {
      setAttaching(null);
    }
  }

  function retry() {
    if (!failed) return;
    if (!failed.question) return setFailed(null);
    // Drop the unanswered question; send() adds it again.
    const turnsNow = useAssistantStore.getState().turns;
    const lastUser = turnsNow[turnsNow.length - 1];
    if (lastUser?.role === 'user' && lastUser.text === failed.question) {
      useAssistantStore.setState({ turns: turnsNow.slice(0, -1) });
    }
    void send(failed.question);
  }

  return (
    <div className="no-print">
      {open && (
        <section
          role="dialog"
          aria-label="AI assistant"
          className="fixed inset-x-2 bottom-2 top-16 z-[60] flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl sm:inset-x-auto sm:left-auto sm:right-5 sm:top-auto sm:bottom-20 sm:h-[560px] sm:max-h-[calc(100vh-7rem)] sm:w-[380px]"
          data-testid="ai-assistant-panel"
        >
          <header className="flex items-center gap-3 border-b border-border px-4 py-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">SoftdigitIMS AI</h2>
              <p className="text-xs text-muted-foreground">Answers from your own data</p>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={() => { clear(); setFailed(null); setLink(null); }} disabled={!turns.length || ask.isPending || !!attaching}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />New chat
            </Button>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => setOpen(false)} aria-label="Close AI assistant">
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </header>

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm" aria-live="polite">
            {unavailable && (
              <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                The AI assistant isn’t set up yet. An administrator needs to add the AI provider key on the server. You can still attach a spreadsheet to import.
              </p>
            )}
            {!turns.length && (
              <div className="space-y-3">
                <p className="text-muted-foreground">Hi! Ask me about your stock, sales, purchases or how to do something in SoftdigitIMS.</p>
                <p className="text-muted-foreground">
                  You can also attach an Excel or CSV file of products, suppliers, customers, opening stock or opening balances, and I’ll get it ready to add.
                  {readsDocuments ? ' Or attach a photo or PDF of a bill, order list or price list, and I’ll read it and draft what it shows.' : ''}
                </p>
                <div className="flex flex-col gap-2">
                  {ASSISTANT_SUGGESTIONS.map((s) => (
                    <button key={s} type="button" disabled={unavailable || ask.isPending} onClick={() => void send(s)}
                      className="rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-accent disabled:opacity-50">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {turns.map((turn, i) => (
              <div key={i} className={cn('flex', turn.role === 'user' ? 'justify-end' : 'justify-start')}>
                <div className={cn('max-w-[85%] rounded-2xl px-3 py-2 leading-relaxed', turn.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground')}
                  data-role={turn.role}>
                  {turn.role === 'assistant' ? <FormattedReply text={turn.text} /> : turn.text}
                </div>
              </div>
            ))}
            {draftCard && (
              <DraftCard
                draft={draftCard}
                busy={decide.isPending ? (decide.variables?.how ?? null) : null}
                onApprove={() => decide.mutate({ id: draftCard.id, how: 'approve' })}
                onCancel={() => decide.mutate({ id: draftCard.id, how: 'cancel' })}
              />
            )}
            {link && (
              <Link to={link} onClick={() => setOpen(false)} className="inline-block text-xs font-medium text-primary underline">
                {link.startsWith('/imports/') ? 'Open this import' : 'Open Data import'}
              </Link>
            )}
            {attaching && (
              <div className="flex items-center gap-2 text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{isSpreadsheet(attaching) ? 'Checking' : 'Reading'} {attaching}…
              </div>
            )}
            {ask.isPending && (
              <div className="flex items-center gap-2 text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Thinking…
              </div>
            )}
            {failed && (
              <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {failed.message}{' '}
                <button type="button" className="font-medium underline" onClick={retry}>{failed.question ? 'Try again' : 'Dismiss'}</button>
              </div>
            )}
          </div>

          <form
            className="border-t border-border p-3"
            onSubmit={(event) => { event.preventDefault(); void send(draft); }}
          >
            <div className="flex items-end gap-2">
              <input
                ref={fileRef}
                type="file"
                accept={readsDocuments ? `${ATTACH_ACCEPT},${DOCUMENT_ACCEPT}` : ATTACH_ACCEPT}
                className="hidden"
                data-testid="ai-assistant-file"
                onChange={(event) => void attach(event.target.files?.[0])}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-10 w-10 shrink-0"
                disabled={!!attaching || ask.isPending}
                onClick={() => fileRef.current?.click()}
                aria-label={readsDocuments ? 'Attach a file, photo or PDF' : 'Attach an Excel or CSV file'}
                title={readsDocuments ? 'Attach an Excel or CSV file, a photo or a PDF' : 'Attach an Excel or CSV file'}
              >
                <Paperclip className="h-4 w-4" aria-hidden="true" />
              </Button>
              <label htmlFor="ai-assistant-input" className="sr-only">Ask the AI assistant</label>
              <textarea
                id="ai-assistant-input"
                ref={inputRef}
                rows={1}
                value={draft}
                maxLength={2000}
                disabled={unavailable}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void send(draft);
                  }
                }}
                placeholder={unavailable ? 'The assistant is not set up yet' : 'Ask about stock, sales, purchases…'}
                className="max-h-32 min-h-10 flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              />
              <Button type="submit" size="icon" className="h-10 w-10 shrink-0" disabled={!draft.trim() || ask.isPending || unavailable} aria-label="Send">
                <Send className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">AI can make mistakes. It drafts changes for you to check; nothing changes until you press Approve.</p>
          </form>
        </section>
      )}

      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-label={open ? 'Close AI assistant' : 'Open AI assistant'}
        aria-expanded={open}
        data-tour="ai-assistant"
        className="fixed bottom-5 right-5 z-40 flex h-12 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-lg transition hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        {open ? <X className="h-5 w-5" aria-hidden="true" /> : <Sparkles className="h-5 w-5" aria-hidden="true" />}
        <span className="hidden sm:inline">{open ? 'Close' : 'Ask AI'}</span>
      </button>
    </div>
  );
}
