import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { assistantApi, type AssistantDraftState, type AssistantTurn } from '@/api/assistant';
import { Button } from '@/components/ui/button';
import { Loader2, Paperclip, RefreshCw, Send, Sparkles, X } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAssistantStore } from '@/lib/assistant-store';
import { cn } from '@/lib/cn';

export const ASSISTANT_SUGGESTIONS = [
  'Which products are low on stock?',
  'Create a purchase order for my low-stock items',
  'Add a new product',
  'Add the products in my Excel sheet',
  'Receive stock from this supplier bill',
];

/** What the panel accepts, matching the API (assistant-attachments.ts). */
export const ASSISTANT_FILE_ACCEPT = '.xlsx,.xls,.csv,.png,.jpg,.jpeg,.webp,.gif,.pdf,.txt';
const ACCEPTED_EXTENSIONS = new Set(ASSISTANT_FILE_ACCEPT.split(',').map((ext) => ext.slice(1)));
export const ASSISTANT_MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

function extensionOf(name: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(name);
  return match ? match[1].toLowerCase() : '';
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Adds picked, dropped or pasted files to those already attached, keeping the ones the
 * assistant accepts. Returns the new list and a message about any left out.
 */
export function addAttachments(current: File[], incoming: File[]): { files: File[]; error: string | null } {
  const files = [...current];
  const problems: string[] = [];
  for (const file of incoming) {
    const ext = extensionOf(file.name) || (file.type.startsWith('image/') ? file.type.slice(6) : '');
    if (!ACCEPTED_EXTENSIONS.has(ext)) {
      problems.push(`"${file.name}" isn't a file I can read (send Excel/CSV, a photo, a PDF or a .txt file)`);
    } else if (IMAGE_EXTENSIONS.has(ext) && file.size > MAX_IMAGE_BYTES) {
      problems.push(`the image "${file.name}" is over 5 MB`);
    } else if (file.size > MAX_FILE_BYTES) {
      problems.push(`"${file.name}" is over 10 MB`);
    } else if (files.length >= ASSISTANT_MAX_FILES) {
      problems.push(`only ${ASSISTANT_MAX_FILES} files can go with one message`);
      break;
    } else {
      files.push(file);
    }
  }
  return { files, error: problems.length ? `Left out: ${problems.join('; ')}.` : null };
}

/** A draft summary for the card: WhatsApp-style *bold* as **bold**, without the "reply approve" line (the card has buttons). */
export function draftSummaryText(summary: string): string {
  return summary
    .split('\n')
    .filter((line) => !/^\s*reply \*?approve\*?/i.test(line))
    .join('\n')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1**$2**')
    .trim();
}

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

const DRAFT_STATE_LABEL: Record<AssistantDraftState, string> = {
  pending: 'Waiting for your approval',
  approved: 'Approved',
  cancelled: 'Cancelled',
  failed: 'Not carried out',
};

/** A drafted action under the assistant's reply, with Approve and Cancel while it waits. */
function DraftCard({
  turn,
  live,
  busy,
  onDecide,
}: {
  turn: AssistantTurn;
  live: boolean;
  busy: 'approve' | 'cancel' | null;
  onDecide: (decision: 'approve' | 'cancel') => void;
}) {
  const draft = turn.draft!;
  const waiting = draft.state === 'pending';
  return (
    <div className="mt-2 rounded-xl border border-primary/30 bg-card p-3 text-foreground shadow-xs" data-testid="assistant-draft" data-state={draft.state}>
      <p className="mb-1.5 text-xs font-semibold text-primary">
        Draft #{draft.number} — {waiting ? (live ? 'waiting for your approval' : 'replaced by a newer draft') : DRAFT_STATE_LABEL[draft.state]}
      </p>
      <div className="text-[13px]"><FormattedReply text={draftSummaryText(draft.summary)} /></div>
      {waiting && live && (
        <div className="mt-3 flex gap-2">
          <Button type="button" size="sm" disabled={busy !== null} onClick={() => onDecide('approve')}>
            {busy === 'approve' && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}Approve
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => onDecide('cancel')}>
            {busy === 'cancel' && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}Cancel
          </Button>
        </div>
      )}
      {waiting && !live && <p className="mt-2 text-xs text-muted-foreground">Replaced by a newer draft.</p>}
    </div>
  );
}

/**
 * The AI assistant: a button in the bottom-right corner that opens a chat panel.
 * Questions (and files: Excel/CSV sheets, photos, PDFs, text) go to the API as the
 * signed-in user, so answers only use data that user may see. The assistant drafts
 * changes; nothing happens until the user presses Approve on the draft.
 */
export function AiAssistant() {
  const { open, setOpen, turns, add, clear, setDraftState } = useAssistantStore();
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [deciding, setDeciding] = useState<{ id: string; decision: 'approve' | 'cancel' } | null>(null);
  const [failed, setFailed] = useState<{ message: string; question: string; files: File[] } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const status = useQuery({ queryKey: ['assistant', 'status'], queryFn: assistantApi.status, enabled: open, staleTime: 5 * 60_000, retry: false });
  const unavailable = status.data?.available === false;
  const ask = useMutation({
    mutationFn: ({ question, history, attached }: { question: string; history: AssistantTurn[]; attached: File[] }) =>
      attached.length ? assistantApi.askWithFiles(question, history, attached) : assistantApi.ask(question, history),
  });
  // The newest draft still waiting is the only one with live buttons (a new draft replaces older ones).
  const liveDraftId = [...turns].reverse().find((turn) => turn.draft?.state === 'pending')?.draft?.id ?? null;

  function attach(incoming: File[]) {
    if (!incoming.length) return;
    const result = addAttachments(files, incoming);
    setFiles(result.files);
    setFileError(result.error);
  }

  async function decide(draftId: string, decision: 'approve' | 'cancel') {
    if (deciding) return;
    setDeciding({ id: draftId, decision });
    try {
      const result = decision === 'approve' ? await assistantApi.approve(draftId) : await assistantApi.cancel(draftId);
      const state: AssistantDraftState = result.status === 'ok' ? (decision === 'approve' ? 'approved' : 'cancelled') : 'failed';
      setDraftState(draftId, state);
      add({ role: 'assistant', text: result.reply });
    } catch (err) {
      add({ role: 'assistant', text: getApiErrorMessage(err, 'That did not go through. Check your connection and try again.') });
    } finally {
      setDeciding(null);
    }
  }

  useEffect(() => {
    listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight });
  }, [turns.length, ask.isPending, open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  async function send(question: string, attached: File[] = files) {
    const text = question.trim();
    if ((!text && !attached.length) || ask.isPending) return;
    const history = useAssistantStore.getState().turns;
    setFailed(null);
    setDraft('');
    setFiles([]);
    setFileError(null);
    add({ role: 'user', text, ...(attached.length ? { files: attached.map((file) => file.name) } : {}) });
    try {
      const result = await ask.mutateAsync({ question: text, history, attached });
      add({
        role: 'assistant',
        text: result.reply,
        ...(result.sig ? { sig: result.sig } : {}),
        ...(result.draft ? { draft: { ...result.draft, state: 'pending' as const } } : {}),
      });
    } catch (err) {
      setFailed({ message: getApiErrorMessage(err, 'The assistant could not answer. Check your connection and try again.'), question: text, files: attached });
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
    void send(failed.question, failed.files);
  }

  return (
    <div className="no-print">
      {open && (
        <section
          role="dialog"
          aria-label="AI assistant"
          className={cn(
            'fixed inset-x-2 bottom-2 top-16 z-[60] flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl sm:inset-x-auto sm:left-auto sm:right-5 sm:top-auto sm:bottom-20 sm:h-[600px] sm:max-h-[calc(100vh-7rem)] sm:w-[400px]',
            dragging && 'ring-2 ring-primary',
          )}
          data-testid="ai-assistant-panel"
          onDragOver={(event) => {
            if (!event.dataTransfer?.types?.includes('Files') || unavailable) return;
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            setDragging(false);
          }}
          onDrop={(event) => {
            if (!event.dataTransfer?.files?.length || unavailable) return;
            event.preventDefault();
            setDragging(false);
            attach(Array.from(event.dataTransfer.files));
          }}
        >
          <header className="flex items-center gap-3 border-b border-border px-4 py-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold">SoftdigitIMS AI</h2>
              <p className="text-xs text-muted-foreground">Answers from your data and does the work for you</p>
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
                <p className="text-muted-foreground">
                  Hi! Ask me about your stock, sales and purchases, or ask me to do the work: add or remove products, raise
                  orders, receive stock, record goods issues, make invoices and move stock. Send an Excel sheet, a photo of a
                  bill or a PDF and I’ll read it. Nothing changes until you press <strong>Approve</strong>.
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
                <div className="max-w-[88%]">
                  <div className={cn('rounded-2xl px-3 py-2 leading-relaxed', turn.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground')}
                    data-role={turn.role}>
                    {turn.files?.length ? (
                      <ul className={cn('flex flex-wrap gap-1', turn.text && 'mb-1.5')} aria-label="Files sent">
                        {turn.files.map((name) => (
                          <li key={name} className="inline-flex items-center gap-1 rounded-md bg-primary-foreground/15 px-1.5 py-0.5 text-xs">
                            <Paperclip className="h-3 w-3" aria-hidden="true" />{name}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {turn.role === 'assistant' ? <FormattedReply text={turn.text} /> : turn.text}
                  </div>
                  {turn.role === 'assistant' && turn.draft && (
                    <DraftCard
                      turn={turn}
                      live={turn.draft.id === liveDraftId}
                      busy={deciding?.id === turn.draft.id ? deciding.decision : null}
                      onDecide={(decision) => void decide(turn.draft!.id, decision)}
                    />
                  )}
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
            {files.length > 0 && (
              <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Attached files">
                {files.map((file, index) => (
                  <li key={`${file.name}-${index}`} className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 text-xs">
                    <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{file.name}</span>
                    <span className="shrink-0 text-muted-foreground">{fileSize(file.size)}</span>
                    <button type="button" className="ml-0.5 shrink-0 rounded hover:bg-accent" aria-label={`Remove ${file.name}`}
                      onClick={() => setFiles((list) => list.filter((_, i) => i !== index))}>
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {fileError && <p role="alert" className="mb-2 text-xs text-destructive">{fileError}</p>}
            <div className="flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ASSISTANT_FILE_ACCEPT}
                className="hidden"
                data-testid="assistant-file-input"
                onChange={(event) => {
                  attach(Array.from(event.target.files ?? []));
                  event.target.value = '';
                }}
              />
              <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" disabled={unavailable || ask.isPending}
                onClick={() => fileInputRef.current?.click()} aria-label="Attach files" title="Attach an Excel sheet, photo, PDF or text file">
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
                onPaste={(event) => {
                  const pasted = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'));
                  if (!pasted.length) return;
                  event.preventDefault();
                  attach(pasted);
                }}
                placeholder={unavailable ? 'The assistant is not set up yet' : 'Ask, or tell me what to do…'}
                className="max-h-32 min-h-10 flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              />
              <Button type="submit" size="icon" className="h-10 w-10 shrink-0" disabled={(!draft.trim() && !files.length) || ask.isPending || unavailable} aria-label="Send">
                <Send className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
            <p className="mt-2 text-[11px] text-muted-foreground">AI can make mistakes. Nothing changes until you press Approve on a draft.</p>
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
