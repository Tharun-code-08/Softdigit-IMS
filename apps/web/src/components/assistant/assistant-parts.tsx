import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { toast } from 'sonner';
import type { AssistantDraft, ChatMessage, ChatSummary } from '@/api/assistant';
import { Button } from '@/components/ui/button';
import { ArrowUp, Check, Copy, Loader2, Paperclip, StopSquare, Trash2 } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { AssistantAvatar, AssistantMark } from './AssistantMark';

/** **bold** inside a line, as text nodes only (never HTML). */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
  );
}

/** Draft summaries are written for WhatsApp (*bold*); the panel's formatting uses **bold**. */
export const fromWhatsApp = (text: string) => text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,:;!?]|$)/g, '$1**$2**');

/** The reply as plain text, for Copy: no ** markers. */
export const plainText = (text: string) => text.replace(/\*\*([^*]+)\*\*/g, '$1');

/** The reply's light formatting: paragraphs, "- " and "1. " lists and **bold**. Text nodes only, never HTML. */
export function FormattedReply({ text, writing = false }: { text: string; writing?: boolean }) {
  const blocks: ReactNode[] = [];
  // A cast, not an annotation: flush() resets it from a closure, which narrowing cannot see.
  let list = null as { ordered: boolean; items: string[] } | null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((b, i) => <li key={i} className="pl-1">{inline(b)}</li>);
    blocks.push(
      list.ordered
        ? <ol key={`ol-${blocks.length}`} className="ml-5 list-decimal space-y-1 marker:text-muted-foreground">{items}</ol>
        : <ul key={`ul-${blocks.length}`} className="ml-5 list-disc space-y-1 marker:text-muted-foreground">{items}</ul>,
    );
    list = null;
  };
  for (const line of text.split('\n')) {
    const bullet = line.match(/^\s*[-•*]\s+(.*)$/);
    const numbered = bullet ? null : line.match(/^\s*\d{1,3}[.)]\s+(.*)$/);
    const item = bullet ?? numbered;
    if (item) {
      const ordered = !!numbered;
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push(item[1]);
      continue;
    }
    flush();
    if (line.trim()) blocks.push(<p key={`p-${blocks.length}`}>{inline(line)}</p>);
  }
  flush();
  return <div className={cn('space-y-2 break-words', writing && 'assistant-caret')}>{blocks}</div>;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(plainText(text));
          setCopied(true);
        } catch {
          toast.error('Copying is blocked in this browser. Select the text to copy it.');
        }
      }}
      className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={copied ? 'Copied' : 'Copy reply'}
      title={copied ? 'Copied' : 'Copy'}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      <span className="sr-only sm:not-sr-only">{copied ? 'Copied' : ''}</span>
    </button>
  );
}

/** What a message on screen needs: a saved message, or the question still on its way. */
export type MessageLike = Pick<ChatMessage, 'role' | 'text'> & Partial<Pick<ChatMessage, 'kind' | 'outcome'>>;

/** How a turn that did not end with an answer is labelled. Labelled turns are never sent back to the model. */
const OUTCOME_LABEL: Partial<Record<ChatMessage['outcome'], string>> = {
  blocked: 'Declined',
  failed: 'Not answered',
  stopped: 'Stopped',
};

function OutcomeTag({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
      {label}
    </span>
  );
}

/** One message: the user's in a bubble on the right, the assistant's beside its mark with a Copy action. */
export function MessageRow({ turn, last }: { turn: MessageLike; last: boolean }) {
  const label = turn.outcome ? OUTCOME_LABEL[turn.outcome] : undefined;
  if (turn.role === 'user') {
    return (
      <div className="flex flex-col items-end gap-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1">
        <div
          className={cn(
            'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-3.5 py-2 leading-relaxed',
            turn.kind === 'attachment' ? 'border border-primary/25 bg-primary/10 text-foreground' : 'bg-primary text-primary-foreground',
          )}
          data-role="user"
        >
          {turn.kind === 'attachment' && <Paperclip className="mr-1.5 inline h-3.5 w-3.5 align-[-2px] text-primary" aria-label="File" />}
          {turn.text}
        </div>
      </div>
    );
  }
  if (turn.kind === 'decision') {
    return (
      <div className="ml-10 flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-foreground" data-role="assistant" data-kind="decision">
        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
        <FormattedReply text={fromWhatsApp(turn.text)} />
      </div>
    );
  }
  return (
    <div className="group flex gap-3 motion-safe:animate-in motion-safe:fade-in-0">
      <AssistantAvatar size={28} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        {label && <div className="mb-1"><OutcomeTag label={label} /></div>}
        <div className={cn('leading-relaxed', label ? 'text-muted-foreground' : 'text-foreground')} data-role="assistant">
          <FormattedReply text={turn.text} />
        </div>
        {!label && (
          <div
            className={cn(
              'mt-1 -ml-1.5 flex gap-1 transition-opacity',
              last ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100',
            )}
          >
            <CopyButton text={turn.text} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The reply as it is being written: the text so far with a caret, and no actions until it is saved. Screen readers
 * hear the saved reply once, not every word: this row is hidden from the live region and the status says it is writing.
 */
export function WritingRow({ text }: { text: string }) {
  return (
    <div className="flex gap-3" data-role="assistant" data-writing="true">
      <AssistantAvatar size={28} className="mt-0.5" />
      <div className="min-w-0 flex-1 leading-relaxed text-foreground">
        <span className="sr-only" role="status">Writing a reply…</span>
        <div aria-hidden="true">
          <FormattedReply text={text} writing />
        </div>
      </div>
    </div>
  );
}

/** A chat loading: placeholder lines where its messages will be. */
export function ChatSkeleton() {
  return (
    <div className="space-y-5" aria-hidden="true">
      <div className="ml-auto h-9 w-1/2 rounded-2xl bg-muted motion-safe:animate-pulse" />
      <div className="flex gap-3">
        <div className="h-7 w-7 shrink-0 rounded-full bg-muted motion-safe:animate-pulse" />
        <div className="flex-1 space-y-2">
          <div className="h-3.5 w-11/12 rounded bg-muted motion-safe:animate-pulse" />
          <div className="h-3.5 w-3/4 rounded bg-muted motion-safe:animate-pulse" />
        </div>
      </div>
    </div>
  );
}

/**
 * Asks before something that cannot be undone, inside the assistant (a page-level dialog would open behind it in
 * full screen). Focus starts on the safe choice; Escape cancels.
 */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-background/70 p-4 backdrop-blur-[2px] motion-safe:animate-in motion-safe:fade-in-0">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="ai-confirm-title"
        aria-describedby="ai-confirm-body"
        className="w-full max-w-sm rounded-xl border border-border bg-card p-5 shadow-xl motion-safe:animate-in motion-safe:zoom-in-95"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      >
        <h3 id="ai-confirm-title" className="text-base font-semibold text-foreground">{title}</h3>
        <div id="ai-confirm-body" className="mt-2 space-y-2 text-sm leading-relaxed text-muted-foreground">{body}</div>
        <div className="mt-5 flex justify-end gap-2">
          <Button ref={cancelRef} type="button" variant="outline" size="sm" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button type="button" variant="destructive" size="sm" onClick={onConfirm} disabled={busy}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Waiting for the answer, or for a file to be read. */
export function ThinkingRow({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3" role="status">
      <AssistantAvatar size={28} />
      <div className="flex items-center gap-2 text-muted-foreground">
        <span className="flex gap-1" aria-hidden="true">
          {[0, 150, 300].map((delay) => (
            <span key={delay} className="h-1.5 w-1.5 rounded-full bg-current motion-safe:animate-bounce" style={{ animationDelay: `${delay}ms` }} />
          ))}
        </span>
        <span className="text-sm">{label}</span>
      </div>
    </div>
  );
}

/** A draft the assistant made, with Approve and Cancel: nothing changes until Approve is pressed. */
export function DraftCard({ draft, busy, onApprove, onCancel }: { draft: AssistantDraft; busy: 'approve' | 'cancel' | null; onApprove: () => void; onCancel: () => void }) {
  return (
    <div className="ml-10 overflow-hidden rounded-xl border border-primary/25 bg-card shadow-sm" data-testid="ai-assistant-draft">
      <div className="flex items-center gap-2 border-b border-primary/15 bg-primary/5 px-3.5 py-2">
        <span className="h-1.5 w-1.5 rounded-full bg-primary motion-safe:animate-pulse" aria-hidden="true" />
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">Draft #{draft.taskNumber} · waiting for you</p>
      </div>
      <div className="px-3.5 py-3 leading-relaxed">
        <FormattedReply text={fromWhatsApp(draft.summary)} />
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={onApprove} disabled={busy !== null}>
            {busy === 'approve' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Approve
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={busy !== null}>
            {busy === 'cancel' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}Cancel
          </Button>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">Nothing is created until you approve. Ask in the chat to change it.</p>
      </div>
    </div>
  );
}

/** The empty chat: who this is, what it can do, and a few questions to start with. */
export function Greeting({
  name,
  wide,
  suggestions,
  readsDocuments,
  disabled,
  onPick,
}: {
  name?: string;
  wide: boolean;
  suggestions: readonly string[];
  readsDocuments: boolean;
  disabled: boolean;
  onPick: (question: string) => void;
}) {
  return (
    <div className={cn('flex flex-col', wide ? 'pt-[8vh]' : 'pt-2')}>
      <span className={cn('mb-4 flex items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15 dark:bg-primary/20', wide ? 'h-12 w-12' : 'h-10 w-10')}>
        <AssistantMark size={wide ? 28 : 22} />
      </span>
      <h3 className={cn('font-semibold tracking-tight text-foreground', wide ? 'text-2xl' : 'text-base')}>
        {name ? `Hello, ${name}.` : 'Hello there.'}
      </h3>
      <p className={cn('mt-1 text-muted-foreground', wide ? 'text-base' : 'text-sm')}>
        Ask about your stock, sales and purchases, or how to do something in SoftdigitIMS.
      </p>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        You can also attach an Excel or CSV file of products, suppliers, customers, opening stock or opening balances, and I’ll get it ready to add.
        {readsDocuments ? ' Or attach a photo or PDF of a bill, order list or price list, and I’ll read it and draft what it shows.' : ''}
      </p>
      <div className={cn('mt-5 grid gap-2', wide && 'sm:grid-cols-2')}>
        {suggestions.map((s) => (
          <button
            key={s}
            type="button"
            disabled={disabled}
            onClick={() => onPick(s)}
            className="group/s flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-left text-sm text-foreground transition-colors hover:border-primary/30 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            {s}
            <ArrowUp className="h-3.5 w-3.5 shrink-0 rotate-45 text-muted-foreground opacity-0 transition-opacity group-hover/s:opacity-100" />
          </button>
        ))}
      </div>
    </div>
  );
}

const DAY = 86_400_000;
export function groupChats(chats: ChatSummary[], now = Date.now()) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const start = today.getTime();
  const groups: { label: string; chats: ChatSummary[] }[] = [
    { label: 'Today', chats: [] },
    { label: 'Yesterday', chats: [] },
    { label: 'Previous 7 days', chats: [] },
    { label: 'Older', chats: [] },
  ];
  for (const chat of chats) {
    const at = Date.parse(chat.updatedAt) || 0;
    const index = at >= start ? 0 : at >= start - DAY ? 1 : at >= start - 7 * DAY ? 2 : 3;
    groups[index].chats.push(chat);
  }
  return groups.filter((g) => g.chats.length);
}

/** The user's saved chats, newest first: pick one to carry on, or delete it. */
export function ChatHistory({
  chats,
  activeId,
  onSelect,
  onDelete,
  loading = false,
  error = false,
  onRetry,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: {
  chats: ChatSummary[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onDelete: (chat: ChatSummary) => void;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}) {
  return (
    <nav aria-label="Chat history" className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-2" aria-busy={loading || undefined}>
        {loading && (
          <div className="space-y-2 px-2 py-2" aria-hidden="true">
            {[80, 65, 72, 50].map((w) => (
              <div key={w} className="h-4 rounded bg-muted motion-safe:animate-pulse" style={{ width: `${w}%` }} />
            ))}
          </div>
        )}
        {error && !loading && (
          <div role="alert" className="px-2 py-6 text-center text-sm text-muted-foreground">
            Your chats could not be loaded.{' '}
            {onRetry && <button type="button" className="font-medium text-primary underline underline-offset-2" onClick={onRetry}>Try again</button>}
          </div>
        )}
        {!loading && !error && !chats.length && <p className="px-2 py-6 text-center text-sm text-muted-foreground">Your chats will appear here.</p>}
        {groupChats(chats).map((group) => (
          <div key={group.label}>
            <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{group.label}</p>
            <ul className="space-y-0.5">
              {group.chats.map((chat) => {
                const active = chat.id === activeId;
                return (
                  <li key={chat.id} className="group/c relative">
                    <button
                      type="button"
                      onClick={() => onSelect(chat.id)}
                      aria-current={active ? 'true' : undefined}
                      className={cn(
                        'w-full truncate rounded-lg py-2 pl-2.5 pr-9 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active ? 'bg-accent font-medium text-foreground' : 'text-foreground/80 hover:bg-accent/60 hover:text-foreground',
                      )}
                    >
                      {chat.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(chat)}
                      aria-label={`Delete chat: ${chat.title}`}
                      title="Delete chat"
                      className={cn(
                        'absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-background hover:text-destructive focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active ? 'opacity-100' : 'opacity-0 group-hover/c:opacity-100 pointer-coarse:opacity-100',
                      )}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {hasMore && (
          <div className="px-2 pb-2">
            <Button type="button" variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={onLoadMore} disabled={loadingMore}>
              {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Show older chats
            </Button>
          </div>
        )}
      </div>
      <p className="border-t border-border px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
        Chats are saved to your account, so they are here after you sign out and on your other devices, until you delete them.
      </p>
    </nav>
  );
}

/** The message box: grows with the text, Enter sends, Shift+Enter adds a line; Stop while waiting. */
export function Composer({
  inputRef,
  fileRef,
  value,
  onChange,
  onSubmit,
  onStop,
  onPasteFile,
  onPickFile,
  accept,
  asking,
  busy,
  unavailable,
  readsDocuments,
  wide,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  fileRef: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  onPasteFile: (file: File) => void;
  onPickFile: (file: File | undefined) => void;
  accept: string;
  asking: boolean;
  busy: boolean;
  unavailable: boolean;
  readsDocuments: boolean;
  wide: boolean;
}) {
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, wide ? 240 : 160)}px`;
  }, [value, wide, inputRef]);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div
        className={cn(
          'rounded-2xl border border-input bg-background shadow-sm transition-shadow focus-within:border-primary/40 focus-within:ring-2 focus-within:ring-primary/15',
          unavailable && 'bg-muted/40',
        )}
      >
        <label htmlFor="ai-assistant-input" className="sr-only">Ask the AI assistant</label>
        <textarea
          id="ai-assistant-input"
          ref={inputRef}
          rows={1}
          value={value}
          maxLength={2000}
          disabled={unavailable}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            // Not while an input method (Hindi, Tamil…) is still composing a word.
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onSubmit();
            }
          }}
          onPaste={(event) => {
            const file = event.clipboardData?.files?.[0];
            if (file) {
              event.preventDefault();
              onPasteFile(file);
            }
          }}
          placeholder={unavailable ? 'The assistant is not set up yet' : 'Ask about stock, sales, purchases…'}
          className={cn(
            'block w-full resize-none bg-transparent px-3.5 pt-3 text-sm leading-relaxed outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed',
            wide ? 'min-h-14 text-[15px]' : 'min-h-11',
          )}
        />
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <input
            ref={fileRef}
            type="file"
            accept={accept}
            className="hidden"
            data-testid="ai-assistant-file"
            onChange={(event) => onPickFile(event.target.files?.[0])}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            aria-label={readsDocuments ? 'Attach a file, photo or PDF' : 'Attach an Excel or CSV file'}
            title={readsDocuments ? 'Attach an Excel or CSV file, a photo or a PDF' : 'Attach an Excel or CSV file'}
          >
            <Paperclip className="h-4 w-4" />
          </Button>
          <div className="flex items-center gap-2">
            {value.length > 1800 && <span className="text-[11px] tabular-nums text-muted-foreground">{value.length}/2000</span>}
            {asking ? (
              <Button type="button" size="icon" variant="outline" className="h-8 w-8 rounded-full" onClick={onStop} aria-label="Stop" title="Stop waiting for the answer">
                <StopSquare className="h-3.5 w-3.5" fill="currentColor" />
              </Button>
            ) : (
              <Button type="submit" size="icon" className="h-8 w-8 rounded-full" disabled={!value.trim() || busy || unavailable} aria-label="Send" title="Send (Enter)">
                <ArrowUp className="h-4 w-4" strokeWidth={2.2} />
              </Button>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
