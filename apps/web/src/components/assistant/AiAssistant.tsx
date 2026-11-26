import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { assistantApi, type AssistantTurn } from '@/api/assistant';
import { Button } from '@/components/ui/button';
import { Loader2, RefreshCw, Send, Sparkles, X } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAssistantStore } from '@/lib/assistant-store';
import { cn } from '@/lib/cn';

export const ASSISTANT_SUGGESTIONS = [
  'Which products are low on stock?',
  'How are sales this week?',
  'How do I receive stock from a supplier?',
  'Which invoices are unpaid?',
];

/** **bold** inside a line, as text nodes only (never HTML). */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
  );
}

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

/**
 * The AI assistant: a button in the bottom-right corner that opens a chat panel.
 * Questions go to the API as the signed-in user, so answers only use data that user
 * may see; the assistant reads data and never changes it.
 */
export function AiAssistant() {
  const { open, setOpen, turns, add, clear } = useAssistantStore();
  const [draft, setDraft] = useState('');
  const [failed, setFailed] = useState<{ message: string; question: string } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const status = useQuery({ queryKey: ['assistant', 'status'], queryFn: assistantApi.status, enabled: open, staleTime: 5 * 60_000, retry: false });
  const unavailable = status.data?.available === false;
  const ask = useMutation({
    mutationFn: ({ question, history }: { question: string; history: AssistantTurn[] }) => assistantApi.ask(question, history),
  });

  useEffect(() => {
    listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight });
  }, [turns.length, ask.isPending, open]);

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
    } catch (err) {
      setFailed({ message: getApiErrorMessage(err, 'The assistant could not answer. Check your connection and try again.'), question: text });
    }
  }

  function retry() {
    if (!failed) return;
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
            <Button type="button" variant="ghost" size="sm" onClick={() => { clear(); setFailed(null); }} disabled={!turns.length || ask.isPending}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />New chat
            </Button>
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => setOpen(false)} aria-label="Close AI assistant">
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </header>

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm" aria-live="polite">
            {unavailable && (
              <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                The AI assistant isn’t set up yet. An administrator needs to add the AI provider key on the server.
              </p>
            )}
            {!turns.length && (
              <div className="space-y-3">
                <p className="text-muted-foreground">Hi! Ask me about your stock, sales, purchases or how to do something in SoftdigitIMS.</p>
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
            {ask.isPending && (
              <div className="flex items-center gap-2 text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Thinking…
              </div>
            )}
            {failed && (
              <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {failed.message}{' '}
                <button type="button" className="font-medium underline" onClick={retry}>Try again</button>
              </div>
            )}
          </div>

          <form
            className="border-t border-border p-3"
            onSubmit={(event) => { event.preventDefault(); void send(draft); }}
          >
            <div className="flex items-end gap-2">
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
            <p className="mt-2 text-[11px] text-muted-foreground">AI can make mistakes. It only reads your data and never changes it.</p>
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
