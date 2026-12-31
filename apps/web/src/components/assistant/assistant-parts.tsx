import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { toast } from 'sonner';
import { assistantApi, type AssistantDraft, type AssistantUsage, DraftListEdit, ChatFilter, ChatMessage, ChatSummary, FeedbackReason, ReplyFeedback } from '@/api/assistant';
import { Button } from '@/components/ui/button';
import { ArrowUp, Check, Copy, Loader2, Paperclip, Pencil, Search, StopSquare, ThumbsDown, ThumbsUp, Trash2, X } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { AssistantAvatar, AssistantMark } from './AssistantMark';
import { ListDraftReview } from './ListDraftReview';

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

export const FEEDBACK_REASONS: Array<[FeedbackReason, string]> = [
  ['wrong_numbers', 'Wrong numbers'],
  ['didnt_answer', 'Didn’t answer'],
  ['too_long', 'Too long'],
  ['other', 'Something else'],
  ['harmful', 'Harmful or offensive'],
];

const actionButton =
  'inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Thumbs up or down on a reply. Pressing the chosen one again takes it back. A thumbs down asks why, with a few fixed
 * choices (nothing typed is kept); answering is optional.
 */
function FeedbackButtons({ feedback, onFeedback }: { feedback: ReplyFeedback | null; onFeedback: (value: ReplyFeedback['value'] | null, reason?: FeedbackReason) => void }) {
  const [askWhy, setAskWhy] = useState(false);
  const [thanks, setThanks] = useState(false);
  const whyRef = useRef<HTMLDivElement>(null);
  // The choices open under the reply: bring them into view when that is the bottom of the chat.
  useEffect(() => {
    if (askWhy) whyRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [askWhy]);
  useEffect(() => {
    if (!thanks) return;
    const timer = window.setTimeout(() => setThanks(false), 2500);
    return () => window.clearTimeout(timer);
  }, [thanks]);
  const value = feedback?.value ?? null;
  const press = (next: ReplyFeedback['value']) => {
    if (value === next) {
      onFeedback(null);
      setAskWhy(false);
      setThanks(false);
      return;
    }
    onFeedback(next);
    setAskWhy(next === 'down');
    setThanks(next === 'up');
  };
  return (
    <>
      <button
        type="button"
        onClick={() => press('up')}
        aria-pressed={value === 'up'}
        aria-label="Helpful"
        title={value === 'up' ? 'You found this helpful (press to undo)' : 'Helpful'}
        className={cn(actionButton, value === 'up' && 'text-primary hover:text-primary')}
      >
        <ThumbsUp className="h-3.5 w-3.5" fill={value === 'up' ? 'currentColor' : 'none'} fillOpacity={0.15} />
      </button>
      <button
        type="button"
        onClick={() => press('down')}
        aria-pressed={value === 'down'}
        aria-label="Not helpful"
        title={value === 'down' ? 'You found this not helpful (press to undo)' : 'Not helpful'}
        className={cn(actionButton, value === 'down' && 'text-foreground')}
      >
        <ThumbsDown className="h-3.5 w-3.5" fill={value === 'down' ? 'currentColor' : 'none'} fillOpacity={0.15} />
      </button>
      {thanks && !askWhy && (
        <span role="status" className="self-center pl-1 text-xs text-muted-foreground motion-safe:animate-in motion-safe:fade-in-0">
          Thanks for the feedback
        </span>
      )}
      {askWhy && value !== 'up' && (
        <div ref={whyRef} role="group" aria-label="What went wrong?" className="flex basis-full flex-wrap items-center gap-1.5 pt-1.5 pl-1.5 motion-safe:animate-in motion-safe:fade-in-0">
          <span className="text-xs text-muted-foreground">What went wrong?</span>
          {FEEDBACK_REASONS.map(([reason, label]) => (
            <button
              key={reason}
              type="button"
              aria-pressed={feedback?.reason === reason}
              onClick={() => {
                onFeedback('down', reason);
                setAskWhy(false);
                setThanks(true);
              }}
              className={cn(
                'rounded-full border px-2.5 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                feedback?.reason === reason ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
          <button type="button" onClick={() => setAskWhy(false)} className={cn(actionButton, 'h-6')} aria-label="Skip">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </>
  );
}

/** What a message on screen needs: a saved message, or the question still on its way. */
export type MessageLike = Pick<ChatMessage, 'role' | 'text'> & Partial<Pick<ChatMessage, 'kind' | 'outcome' | 'photos' | 'attachment' | 'delivery' | 'scheduled' | 'fromWeb' | 'instant'>>;

/** What a message the assistant sent by itself is called in the chat. */
const SCHEDULED_LABEL: Record<string, string> = { daily_summary: 'Daily summary', low_stock_alert: 'Low stock alert', overdue_payment: 'Payment reminder' };

/** A WhatsApp template is kept as its name ("[daily_business_summary]"): shown as what it was, not as code. */
function shownText(turn: MessageLike): string {
  const template = /^\[([a-z0-9_]{1,60})\]$/.exec(turn.text.trim());
  return template ? `Sent on WhatsApp as the approved message “${template[1]!.replace(/_/g, ' ')}”.` : turn.text;
}

/** Photos already fetched this session (a chat refetch or re-render shows them again, not downloads them). */
const photoUrlCache = new Map<string, { url: string; at: number }>();
const PHOTO_CACHE_LIMIT = 300;

/** The photos a reply read, as small pictures (fetched with your sign-in, shown only while they are still kept). */
export function MessagePhotos({ photos }: { photos: NonNullable<ChatMessage['photos']> }) {
  const [urls, setUrls] = useState<Array<{ key: string; url: string }>>([]);
  // The effect works from the photos' identity in content, not in reference: a refetch makes a new
  // array of the same readings every 5 s (WhatsApp chats poll), and only content changes refetch.
  const photosKey = useMemo(() => photos.map((p) => `${p.reading}:${p.count}`).join('|'), [photos]);
  const photosOfKey = useRef(photos);
  photosOfKey.current = photos;
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const found: Array<{ key: string; url: string }> = [];
      for (const p of photosOfKey.current) {
        for (let i = 0; i < Math.min(p.count, 4); i += 1) {
          const cacheKey = `${p.reading}-${i}`;
          const cached = photoUrlCache.get(cacheKey);
          if (cached) {
            cached.at = Date.now();
            found.push({ key: cacheKey, url: cached.url });
            continue;
          }
          try {
            const blob = await assistantApi.photo(p.reading, i);
            if (!blob.type.startsWith('image/')) continue;
            const url = URL.createObjectURL(blob);
            photoUrlCache.set(cacheKey, { url, at: Date.now() });
            // Bounded cache: the least recently set picture's url is revoked when it is evicted.
            while (photoUrlCache.size > PHOTO_CACHE_LIMIT) {
              const oldest = photoUrlCache.keys().next().value;
              if (oldest === undefined) break;
              const evicted = photoUrlCache.get(oldest);
              photoUrlCache.delete(oldest);
              if (evicted) URL.revokeObjectURL(evicted.url);
            }
            found.push({ key: cacheKey, url });
          } catch {
            // Gone (older than 30 days) or not yours: nothing to show.
          }
        }
      }
      if (!cancelled) setUrls(found);
    })();
    return () => {
      cancelled = true;
    };
  }, [photosKey]);
  if (!urls.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2" data-testid="message-photos">
      {urls.map((u, i) => (
        <a key={u.key} href={u.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-border">
          <img loading="lazy" decoding="async" src={u.url} alt={`Photo ${i + 1} the assistant read`} className="h-20 w-20 object-cover" />
        </a>
      ))}
    </div>
  );
}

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
export function MessageRow({
  turn,
  last,
  feedback = null,
  onFeedback,
}: {
  turn: MessageLike;
  last: boolean;
  feedback?: ReplyFeedback | null;
  /** Given for replies that can be rated (saved, answered in full). */
  onFeedback?: (value: ReplyFeedback['value'] | null, reason?: FeedbackReason) => void;
}) {
  const label = turn.outcome ? OUTCOME_LABEL[turn.outcome] : undefined;
  if (turn.role === 'user') {
    return (
      <div className="flex flex-col items-end gap-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1">
        <div
          className={cn(
            'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-3.5 py-2 leading-relaxed',
            turn.kind === 'attachment' || turn.attachment ? 'border border-primary/25 bg-primary/10 text-foreground' : 'bg-primary text-primary-foreground',
          )}
          data-role="user"
        >
          {(turn.kind === 'attachment' || turn.attachment) && <Paperclip className="mr-1.5 inline h-3.5 w-3.5 align-[-2px] text-primary" aria-label="File" />}
          {turn.text}
        </div>
        {turn.fromWeb && <span className="text-[10px] text-muted-foreground">Sent from the website</span>}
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
        {(label || turn.scheduled || turn.delivery || turn.instant) && (
          <div className="mb-1 flex flex-wrap gap-1">
            {label && <OutcomeTag label={label} />}
            {turn.scheduled && <OutcomeTag label={SCHEDULED_LABEL[turn.scheduled] ?? 'Scheduled message'} />}
            {turn.instant && <OutcomeTag label="Instant answer · free" />}
            {turn.delivery === 'failed' && (
              <span className="inline-flex items-center rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-destructive">
                Not delivered to WhatsApp
              </span>
            )}
          </div>
        )}
        <div className={cn('leading-relaxed', label ? 'text-muted-foreground' : 'text-foreground')} data-role="assistant">
          <FormattedReply text={shownText(turn)} />
        </div>
        {turn.photos && turn.photos.length > 0 && <MessagePhotos photos={turn.photos} />}
        {!label && (
          <div
            className={cn(
              'mt-1 -ml-1.5 flex flex-wrap gap-1 transition-opacity',
              last || feedback ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100',
            )}
          >
            <CopyButton text={turn.text} />
            {onFeedback && <FeedbackButtons feedback={feedback} onFeedback={onFeedback} />}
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

/** The day the allowance starts again, as people in India see it ("1 Jan"). */
export function resetDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}
export function allowanceText(usage: AssistantUsage): string {
  return `${usage.percentUsed}% of this month’s AI allowance used · resets ${resetDay(usage.resetsAt)}`;
}
const meterColor = (usage: AssistantUsage) =>
  usage.state === 'reached' ? 'text-destructive' : usage.state === 'near' ? 'text-amber-500 dark:text-amber-400' : 'text-primary';

/** A small ring for the panel's header: the share of the month's allowance used. Hover or focus for the words. */
export function UsageRing({ usage, className }: { usage: AssistantUsage; className?: string }) {
  const r = 8;
  const length = 2 * Math.PI * r;
  const text = allowanceText(usage);
  return (
    <span
      role="progressbar"
      tabIndex={0}
      aria-label="AI allowance used this month"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={usage.percentUsed}
      aria-valuetext={text}
      title={text}
      data-state={usage.state}
      className={cn('inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
    >
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className={meterColor(usage)}>
        <circle cx="10" cy="10" r={r} fill="none" stroke="currentColor" strokeOpacity={0.18} strokeWidth="2.5" />
        <circle
          cx="10"
          cy="10"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - Math.min(100, usage.percentUsed) / 100)}
          transform="rotate(-90 10 10)"
          className="transition-[stroke-dashoffset] duration-500 motion-reduce:transition-none"
        />
      </svg>
    </span>
  );
}

/** The allowance as a bar with its words, for the full-screen sidebar. */
export function UsageBar({ usage }: { usage: AssistantUsage }) {
  return (
    <div className="px-4 pt-3" data-state={usage.state}>
      <div className="flex items-baseline justify-between gap-2 text-[11px] text-muted-foreground">
        <span>AI allowance this month</span>
        <span className="tabular-nums text-foreground">{usage.percentUsed}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="AI allowance used this month"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={usage.percentUsed}
        aria-valuetext={allowanceText(usage)}
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className={cn('h-full rounded-full bg-current transition-[width] duration-500 motion-reduce:transition-none', meterColor(usage))} style={{ width: `${usage.percentUsed}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">Resets {resetDay(usage.resetsAt)}</p>
    </div>
  );
}

/** Said above the message box once the allowance is nearly or fully used. */
export function UsageNotice({ usage }: { usage: AssistantUsage }) {
  if (usage.state === 'ok') return null;
  const reached = usage.state === 'reached';
  return (
    <p
      role={reached ? 'alert' : 'status'}
      className={cn(
        'mb-2 rounded-lg border px-3 py-2 text-xs',
        reached
          ? 'border-destructive/30 bg-destructive/5 text-destructive'
          : 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200',
      )}
    >
      {reached
        ? `You’ve used this month’s AI allowance. The assistant is back on ${resetDay(usage.resetsAt)}. You can still attach a spreadsheet to import.`
        : `You’ve used ${usage.percentUsed}% of this month’s AI allowance. It resets on ${resetDay(usage.resetsAt)}.`}
    </p>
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
export function DraftCard({
  draft,
  busy,
  saving = false,
  onApprove,
  onCancel,
  onRetry,
  onEdit,
}: {
  draft: AssistantDraft;
  busy: 'approve' | 'cancel' | 'retry' | null;
  /** A change to the list is being saved. */
  saving?: boolean;
  onApprove: () => void;
  onCancel: () => void;
  onRetry?: () => void;
  onEdit?: (edits: DraftListEdit[]) => void;
}) {
  // A list that stopped partway: what was done stays done, and Retry carries on with the rest.
  const stopped = draft.status === 'FAILED';
  const blocked = !stopped && (draft.list?.blockers.length ?? 0) > 0;
  return (
    <div className={cn('ml-10 overflow-hidden rounded-xl border bg-card shadow-sm', stopped ? 'border-amber-500/40' : 'border-primary/25')} data-testid="ai-assistant-draft">
      <div className={cn('flex items-center gap-2 border-b px-3.5 py-2', stopped ? 'border-amber-500/30 bg-amber-500/10' : 'border-primary/15 bg-primary/5')}>
        <span className={cn('h-1.5 w-1.5 rounded-full motion-safe:animate-pulse', stopped ? 'bg-amber-500' : 'bg-primary')} aria-hidden="true" />
        <p className={cn('text-xs font-semibold uppercase tracking-wide', stopped ? 'text-amber-700 dark:text-amber-300' : 'text-primary')}>
          Draft #{draft.taskNumber} · {stopped ? 'stopped partway' : 'waiting for you'}
        </p>
      </div>
      <div className="px-3.5 py-3 leading-relaxed">
        {draft.list ? (
          <ListDraftReview list={draft.list} readOnly={stopped || !onEdit} saving={saving} onEdit={(edits) => onEdit?.(edits)} />
        ) : (
          <FormattedReply text={fromWhatsApp(draft.summary)} />
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {stopped ? (
            <Button type="button" size="sm" onClick={onRetry} disabled={busy !== null || !onRetry}>
              {busy === 'retry' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Retry the rest
            </Button>
          ) : (
            <>
              <Button type="button" size="sm" onClick={onApprove} disabled={busy !== null || saving || blocked} title={blocked ? 'Fix what is listed above first' : undefined}>
                {busy === 'approve' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Approve
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={busy !== null}>
                {busy === 'cancel' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}Cancel
              </Button>
            </>
          )}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          {stopped
            ? 'The steps that finished stay done. Retry runs only what is left.'
            : draft.list
              ? 'Nothing is created until you approve. Change any cell above, or ask in the chat.'
              : 'Nothing is created until you approve. Ask in the chat to change it.'}
        </p>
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
        {readsDocuments ? ' Or attach up to 4 photos of a paper, even a handwritten note or order list in English, Tamil or Hindi, and I’ll read it and draft what it shows for you to check.' : ''}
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
  onRename,
  query = '',
  onQueryChange,
  filter = 'all',
  onFilterChange,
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
  /** Resolves when saved; rejects to keep the field open. */
  onRename?: (chat: ChatSummary, title: string) => Promise<unknown>;
  query?: string;
  onQueryChange?: (q: string) => void;
  /** Which chats are listed: all, made here, or held on WhatsApp. */
  filter?: ChatFilter;
  onFilterChange?: (filter: ChatFilter) => void;
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Older chats load as the end of the list scrolls into view (the button stays for keyboards and old browsers).
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || loadingMore || !onLoadMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) onLoadMore();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, onLoadMore]);

  const startRename = (chat: ChatSummary) => {
    setEditing(chat.id);
    setDraft(chat.title);
  };
  const finishRename = async (chat: ChatSummary) => {
    const title = draft.replace(/\s+/g, ' ').trim();
    if (!onRename || saving) return;
    if (!title || title === chat.title) return setEditing(null);
    setSaving(true);
    try {
      await onRename(chat, title);
      setEditing(null);
    } catch {
      // The caller says what went wrong; the field stays open to try again.
    } finally {
      setSaving(false);
    }
  };

  const searching = query.trim().length > 0;
  return (
    <nav aria-label="Chat history" className="flex min-h-0 flex-1 flex-col">
      {onQueryChange && (
        <div className="px-2 pt-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) {
                  event.preventDefault();
                  event.stopPropagation();
                  onQueryChange('');
                }
              }}
              placeholder="Search chats"
              aria-label="Search chats"
              maxLength={100}
              className="h-8 w-full rounded-lg border border-input bg-background pl-8 pr-7 text-sm outline-none placeholder:text-muted-foreground focus:border-primary/40 focus:ring-2 focus:ring-primary/15 [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                aria-label="Clear search"
                className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}
      {onFilterChange && (
        <div className="flex gap-1 px-2 pt-2" role="radiogroup" aria-label="Show chats">
          {(
            [
              ['all', 'All'],
              ['app', 'Web'],
              ['whatsapp', 'WhatsApp'],
            ] as const
          ).map(([value, text]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={filter === value}
              onClick={() => onFilterChange(value)}
              className={cn(
                'h-7 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                filter === value ? 'border-primary/40 bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {text}
            </button>
          ))}
        </div>
      )}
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
        {!loading && !error && !chats.length && (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            {searching ? `No chats match “${query.trim()}”.` : 'Your chats will appear here.'}
          </p>
        )}
        {groupChats(chats).map((group) => (
          <div key={group.label}>
            <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{group.label}</p>
            <ul className="space-y-0.5">
              {group.chats.map((chat) => {
                const active = chat.id === activeId;
                if (editing === chat.id) {
                  return (
                    <li key={chat.id}>
                      <input
                        autoFocus
                        value={draft}
                        maxLength={60}
                        disabled={saving}
                        aria-label="Chat name"
                        onChange={(event) => setDraft(event.target.value)}
                        onFocus={(event) => event.currentTarget.select()}
                        onBlur={() => void finishRename(chat)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            void finishRename(chat);
                          } else if (event.key === 'Escape') {
                            event.preventDefault();
                            event.stopPropagation();
                            setEditing(null);
                          }
                        }}
                        className="h-9 w-full rounded-lg border border-primary/40 bg-background px-2.5 text-sm outline-none ring-2 ring-primary/15"
                      />
                    </li>
                  );
                }
                return (
                  <li key={chat.id} className="group/c relative">
                    <button
                      type="button"
                      onClick={() => onSelect(chat.id)}
                      onDoubleClick={() => onRename && chat.source !== 'whatsapp' && startRename(chat)}
                      aria-current={active ? 'true' : undefined}
                      className={cn(
                        'w-full truncate rounded-lg py-2 pl-2.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        onRename && chat.source !== 'whatsapp' ? 'pr-16' : chat.source === 'whatsapp' ? 'pr-3' : 'pr-9',
                        active ? 'bg-accent font-medium text-foreground' : 'text-foreground/80 hover:bg-accent/60 hover:text-foreground',
                      )}
                    >
                      {chat.title}
                      {chat.source === 'whatsapp' && <span className="ml-2 rounded-full border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">WhatsApp</span>}
                    </button>
                    <span
                      className={cn(
                        'absolute right-1 top-1/2 flex -translate-y-1/2 gap-0.5 transition-opacity focus-within:opacity-100',
                        active ? 'opacity-100' : 'opacity-0 group-hover/c:opacity-100 pointer-coarse:opacity-100',
                      )}
                    >
                      {onRename && chat.source !== 'whatsapp' && (
                        <button
                          type="button"
                          onClick={() => startRename(chat)}
                          aria-label={`Rename chat: ${chat.title}`}
                          title="Rename"
                          className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {chat.source !== 'whatsapp' && <button
                        type="button"
                        onClick={() => onDelete(chat)}
                        aria-label={`Delete chat: ${chat.title}`}
                        title="Delete chat"
                        className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {hasMore && (
          <div ref={sentinelRef} className="px-2 pb-2">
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
  blocked,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  fileRef: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  onPasteFile: (files: File[]) => void;
  onPickFile: (files: File[]) => void;
  accept: string;
  asking: boolean;
  busy: boolean;
  unavailable: boolean;
  readsDocuments: boolean;
  wide: boolean;
  /** Why questions cannot be asked right now (the allowance is used up); files can still be attached. */
  blocked?: string | null;
}) {
  const noQuestions = unavailable || !!blocked;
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
          noQuestions && 'bg-muted/40',
        )}
      >
        <label htmlFor="ai-assistant-input" className="sr-only">Ask the AI assistant</label>
        <textarea
          id="ai-assistant-input"
          ref={inputRef}
          rows={1}
          value={value}
          maxLength={2000}
          disabled={noQuestions}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            // Not while an input method (Hindi, Tamil…) is still composing a word.
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onSubmit();
            }
          }}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData?.files ?? []);
            if (files.length) {
              event.preventDefault();
              onPasteFile(files);
            }
          }}
          placeholder={unavailable ? 'The assistant is not set up yet' : (blocked ?? 'Ask about stock, sales, purchases…')}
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
            multiple={readsDocuments}
            className="hidden"
            data-testid="ai-assistant-file"
            onChange={(event) => onPickFile(Array.from(event.target.files ?? []))}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            aria-label={readsDocuments ? 'Attach a file, photo or PDF' : 'Attach an Excel or CSV file'}
            title={readsDocuments ? 'Attach an Excel or CSV file, up to 4 photos of a paper, or a PDF' : 'Attach an Excel or CSV file'}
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
              <Button type="submit" size="icon" className="h-8 w-8 rounded-full" disabled={!value.trim() || busy || noQuestions} aria-label="Send" title="Send (Enter)">
                <ArrowUp className="h-4 w-4" strokeWidth={2.2} />
              </Button>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
