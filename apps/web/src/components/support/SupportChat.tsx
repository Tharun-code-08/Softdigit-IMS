import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Loader2, MessageCircle, Plus, Send, Star, User, X } from '@/components/ui/icons';
import { supportApi, SUPPORT_MESSAGE_MAX, type SupportConversation, type SupportMessage, type SupportStatus } from '@/api/support';
import { useAssistantStore } from '@/lib/assistant-store';
import { cn } from '@/lib/cn';
import { loadSupportDraft, saveSupportDraft, useSupportStore } from '@/lib/support-store';

/** Open chat: every 3 seconds. Closed panel with a chat in progress: every 15 seconds, for the new-reply dot. */
export const OPEN_POLL_MS = 3_000;
export const CLOSED_POLL_MS = 15_000;

type Pending = { clientKey: string; body: string; state: 'sending' | 'failed' };

const ACTIVE: SupportStatus[] = ['BOT', 'WAITING_HUMAN', 'HUMAN', 'PENDING_CUSTOMER'];

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

function statusLine(conv: SupportConversation | null): string {
  const ticket = conv?.ticketRef ? `${conv.teamName ? ` (${conv.teamName} team)` : ''}, request ${conv.ticketRef}` : '';
  switch (conv?.status) {
    case 'BOT':
      return 'You are chatting with the SoftDigit assistant, an AI. Ask for a person at any time.';
    case 'WAITING_HUMAN':
      return (
        `Waiting for a person from the SoftDigit team${ticket}.` +
        (conv.typicalFirstResponseMinutes ? ` Replies usually take about ${humanMinutes(conv.typicalFirstResponseMinutes)}.` : ' They will reply here as soon as they can.')
      );
    case 'HUMAN':
      return `A person from the SoftDigit team is handling this${ticket}.`;
    case 'PENDING_CUSTOMER':
      return 'The SoftDigit team has replied. Reply here if you need more help.';
    case 'RESOLVED':
      return 'This conversation is resolved.';
    default:
      return 'Ask a question. The SoftDigit assistant, an AI, answers first; a person can take over.';
  }
}

export function humanMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

/**
 * Was this reply helpful? The 👍/👎 below an assistant reply; shown until rated, then the marker. A 👎 can carry a note
 * — the wrong-answer report the support team's dashboard reads.
 */
function Thumbs({ conversationId, messageId }: { conversationId: string; messageId: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const rate = async (helpful: boolean) => {
    let note: string | undefined;
    if (!helpful) note = window.prompt('Anything wrong? (optional — your words go to the support team)') ?? undefined;
    setState('busy');
    try {
      await supportApi.helpful(conversationId, messageId, helpful, note);
      setState('done');
    } catch {
      setState('idle');
    }
  };
  if (state === 'done') return <span className="mt-0.5 text-[11px] text-muted-foreground">Thanks — noted.</span>;
  return (
    <span className="mt-0.5 flex gap-2 text-[11px] text-muted-foreground">
      <button type="button" className="max-md:min-h-10 max-md:text-xs max-md:underline underline-offset-2 hover:underline disabled:opacity-50" disabled={state === 'busy'} onClick={() => void rate(true)}>
        Helpful
      </button>
      <button type="button" className="max-md:min-h-10 max-md:text-xs max-md:underline underline-offset-2 hover:underline disabled:opacity-50" disabled={state === 'busy'} onClick={() => void rate(false)}>
        Not helpful
      </button>
    </span>
  );
}

function senderLabel(m: SupportMessage): string {
  if (m.sender === 'USER') return 'You';
  if (m.sender === 'AGENT') return 'SoftDigit team';
  if (m.sender === 'BOT') return 'Assistant (AI)';
  return '';
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return visible;
}

/**
 * The support chat. Mounted once in the app layout and shown only where the workspace has support chat turned on.
 * A Support button sits just above the Ask AI button in the bottom-right corner (hidden while the assistant is open),
 * and Help & Support opens it too. Only one of the two panels is open at a time. Messages are retried with the same
 * key, so a retry never sends twice.
 */
export function SupportChat() {
  const open = useSupportStore((s) => s.open);
  const setSupportOpen = useSupportStore((s) => s.setOpen);
  const assistantOpen = useAssistantStore((s) => s.open);
  const aiOff = useAssistantStore((s) => s.switchedOff);
  const visible = usePageVisible();
  const { data: availability } = useQuery({ queryKey: ['support', 'availability'], queryFn: supportApi.availability, staleTime: 5 * 60_000, retry: false });
  const available = availability?.available === true;

  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [draft, setDraft] = useState(loadSupportDraft);
  const [wantPerson, setWantPerson] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  // "New chat": the old conversation is ended and the panel stays empty until the first message starts the next one.
  const [fresh, setFresh] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const freshRef = useRef(false);
  freshRef.current = fresh;
  const markedRef = useRef<string | null>(null);
  const convRef = useRef<SupportConversation | null>(null);
  const messagesRef = useRef<SupportMessage[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  convRef.current = conversation;
  messagesRef.current = messages;

  const merge = useCallback((incoming: SupportMessage[], replace = false) => {
    setMessages((prev) => {
      const base = replace ? [] : prev;
      const seen = new Set(base.map((m) => m.id));
      const added = incoming.filter((m) => !seen.has(m.id));
      return added.length ? [...base, ...added] : base;
    });
    const keys = new Set(incoming.map((m) => m.clientKey).filter(Boolean));
    if (keys.size) setPending((prev) => prev.filter((p) => !keys.has(p.clientKey)));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const conv = convRef.current;
      if (!conv && freshRef.current) {
        // A new chat with nothing sent yet: the last conversation is not loaded back.
        setLoaded(true);
        setLoadError(false);
        return;
      }
      if (conv && conv.status !== 'CLOSED') {
        const last = messagesRef.current.at(-1)?.id;
        const page = await supportApi.after(conv.id, last);
        setConversation(page.conversation);
        merge(page.messages);
      } else {
        const thread = await supportApi.current();
        setConversation(thread.conversation);
        merge(thread.messages, true);
      }
      setLoaded(true);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, [merge]);

  // First load, then polling: fast while open, slow while closed with a chat in progress, none in a hidden tab.
  const active = Boolean(conversation && ACTIVE.includes(conversation.status));
  useEffect(() => {
    if (!available) return;
    if (!loaded) void refresh();
  }, [available, loaded, refresh]);
  useEffect(() => {
    if (!available || !visible || !loaded) return;
    const every = open ? OPEN_POLL_MS : active ? CLOSED_POLL_MS : null;
    if (!every) return;
    if (open) void refresh();
    const timer = setInterval(() => void refresh(), every);
    return () => clearInterval(timer);
  }, [available, visible, open, active, loaded, refresh]);

  useEffect(() => saveSupportDraft(draft), [draft]);

  // The two panels share the bottom-right corner: opening support closes the assistant.
  useEffect(() => {
    if (open && useAssistantStore.getState().open) useAssistantStore.getState().setOpen(false);
  }, [open]);

  // Opening the panel marks every reply as seen, on the server: the mobile app then shows it as read too.
  const newest = messages.at(-1)?.id ?? null;
  const unreadCount = conversation?.unread ?? 0;
  useEffect(() => {
    const conv = convRef.current;
    if (!open || !conv || !newest || unreadCount === 0 || markedRef.current === newest) return;
    markedRef.current = newest;
    supportApi
      .read(conv.id, newest)
      .then((res) => setConversation((c) => (c && c.id === conv.id ? { ...c, unread: res.unread } : c)))
      .catch(() => {
        // Not marked: the badge stays until the next try. Reading is never worth an error message.
        markedRef.current = null;
      });
  }, [open, newest, unreadCount]);
  useEffect(() => {
    const list = listRef.current;
    if (open && list) list.scrollTop = list.scrollHeight;
  }, [open, messages.length, pending.length]);

  const deliver = useCallback(
    async (item: Pending) => {
      setPending((prev) => prev.map((p) => (p.clientKey === item.clientKey ? { ...p, state: 'sending' } : p)));
      try {
        const res = await supportApi.send(item.body, item.clientKey);
        const startedNew = res.conversation.id !== convRef.current?.id;
        setFresh(false);
        setConversation(res.conversation);
        merge([res.message], startedNew);
        if (wantPerson && res.conversation.status === 'BOT') {
          setWantPerson(false);
          const moved = await supportApi.human(res.conversation.id);
          setConversation(moved.conversation);
          void refresh();
        }
      } catch {
        setPending((prev) => prev.map((p) => (p.clientKey === item.clientKey ? { ...p, state: 'failed' } : p)));
      }
    },
    [merge, refresh, wantPerson],
  );

  const submit = () => {
    const body = draft.trim();
    if (!body || body.length > SUPPORT_MESSAGE_MAX) return;
    const item: Pending = { clientKey: newKey(), body, state: 'sending' };
    setPending((prev) => [...prev, item]);
    setDraft('');
    void deliver(item);
  };

  const act = async (fn: () => Promise<{ conversation: SupportConversation }>) => {
    setBusy(true);
    setActionError(null);
    try {
      const res = await fn();
      setConversation(res.conversation);
      void refresh();
    } catch {
      setActionError('That did not work. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  /** Ends the current conversation (if it is still going) and shows an empty chat; the next message starts a new one. */
  const startNewChat = async () => {
    setConfirmNew(false);
    setActionError(null);
    const conv = convRef.current;
    if (conv && ACTIVE.includes(conv.status)) {
      setBusy(true);
      try {
        await supportApi.resolve(conv.id);
      } catch {
        setActionError('Could not start a new chat. Check your connection and try again.');
        setBusy(false);
        return;
      }
      setBusy(false);
    }
    setFresh(true);
    setConversation(null);
    setMessages([]);
    setPending([]);
    setWantPerson(false);
    markedRef.current = null;
  };
  // A person is involved: ask before ending their conversation.
  const askNewChat = () => {
    const status = convRef.current?.status;
    if (status === 'WAITING_HUMAN' || status === 'HUMAN' || status === 'PENDING_CUSTOMER') setConfirmNew(true);
    else void startNewChat();
  };

  if (!available) return null;

  const unread = unreadCount > 0;
  const status = conversation?.status ?? null;

  if (!open) {
    if (assistantOpen) return null;
    return (
      <button
        type="button"
        onClick={() => setSupportOpen(true)}
        data-testid="support-launcher"
        data-idle={unread ? undefined : ''}
        className={cn(
          'm-lift fixed right-5 z-40 flex h-11 items-center gap-2 rounded-full border border-border bg-card pl-3 pr-4 text-sm font-semibold text-foreground shadow-lg transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 max-sm:pr-3',
          aiOff ? 'bottom-5' : 'bottom-20',
        )}
        aria-label={unread ? 'Support chat, new reply' : 'Support chat'}
      >
        <MessageCircle className="h-4 w-4" />
        <span className="hidden sm:inline">Support</span>
        {unread && <span className="h-2 w-2 rounded-full bg-primary" aria-hidden="true" />}
      </button>
    );
  }

  return (
    <section
      role="dialog"
      aria-label="Support chat"
      className="fixed inset-x-2 bottom-2 top-16 z-[60] flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl sm:inset-x-auto sm:bottom-20 sm:right-5 sm:top-auto sm:h-[560px] sm:max-h-[calc(100vh-7rem)] sm:w-[380px]"
    >
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">SoftDigit support</h2>
          <p className="mt-0.5 text-xs text-muted-foreground" data-testid="support-status">
            {statusLine(conversation)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {(conversation || messages.length > 0) && (
            <button
              type="button"
              disabled={busy}
              onClick={askNewChat}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 max-md:min-h-10 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
              title="End this conversation and start a new one"
            >
              <Plus className="h-3.5 w-3.5" /> New chat
            </button>
          )}
          <button type="button" onClick={() => setSupportOpen(false)} className="rounded-md p-1 max-md:flex max-md:h-10 max-md:w-10 max-md:items-center max-md:justify-center text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Close support chat">
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>
      {confirmNew && (
        <div role="alertdialog" aria-label="Start a new chat" className="space-y-2 border-b border-border bg-muted/50 px-4 py-3 text-xs">
          <p>This ends the conversation with the SoftDigit team. Start a new chat?</p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void startNewChat()} className="rounded-md bg-primary px-2.5 py-1 max-md:min-h-10 font-semibold text-primary-foreground disabled:opacity-50">
              Yes, new chat
            </button>
            <button type="button" onClick={() => setConfirmNew(false)} className="rounded-md border border-border px-2.5 py-1 max-md:min-h-10 font-medium hover:bg-muted">
              Keep this chat
            </button>
          </div>
        </div>
      )}

      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite">
        {!loaded && !loadError && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        )}
        {loadError && (
          <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
            <AlertCircle className="h-4 w-4" /> Cannot reach support right now. Retrying…
          </p>
        )}
        {loaded && messages.length === 0 && pending.length === 0 && (
          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            Replies may come from an AI assistant first, and a person from the SoftDigit team can join. Never share passwords, card numbers or one-time
            codes here. Conversations are kept to help you and to improve support.
          </p>
        )}
        {messages.map((m) =>
          m.sender === 'SYSTEM' ? (
            <p key={m.id} className="text-center text-xs text-muted-foreground">
              {m.body}
            </p>
            ) : (
              <div key={m.id} className={cn('flex flex-col', m.sender === 'USER' ? 'items-end' : 'items-start')}>
                <span className="mb-0.5 text-[11px] text-muted-foreground">{senderLabel(m)}</span>
                <p
                  className={cn(
                    'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm',
                    m.sender === 'USER' ? 'bg-primary text-primary-foreground' : m.sender === 'AGENT' ? 'border border-primary/30 bg-primary/5' : 'bg-muted',
                  )}
                >
                  {m.body}
                </p>
                {m.sender === 'BOT' && m.helpful === null && conversation && <Thumbs conversationId={conversation.id} messageId={m.id} />}
                {m.sender === 'BOT' && m.helpful !== null && <span className="mt-0.5 text-[11px] text-muted-foreground">{m.helpful ? 'Marked helpful' : 'Marked not helpful'}</span>}
              </div>
            ),
        )}
        {pending.map((p) => (
          <div key={p.clientKey} className="flex flex-col items-end">
            <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary/70 px-3 py-2 text-sm text-primary-foreground">{p.body}</p>
            {p.state === 'sending' ? (
              <span className="mt-0.5 text-[11px] text-muted-foreground">Sending…</span>
            ) : (
              <span className="mt-0.5 flex items-center gap-1 text-[11px] text-destructive">
                Not sent.
                <button type="button" className="font-semibold underline" onClick={() => void deliver(p)}>
                  Retry
                </button>
              </span>
            )}
          </div>
        ))}
        {status === 'BOT' && messages.at(-1)?.sender === 'USER' && pending.length === 0 && (
          <p className="text-xs text-muted-foreground">The assistant is writing…</p>
        )}
      </div>

      {status === 'RESOLVED' && conversation && (
        <div className="space-y-2 border-t border-border px-4 py-3 text-sm">
          {conversation.rating ? (
            <p className="text-xs text-muted-foreground">Thanks for rating this conversation.</p>
          ) : (
            <div className="flex items-center gap-1" role="group" aria-label="Rate this conversation">
              <span className="mr-1 text-xs text-muted-foreground">How did we do?</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" disabled={busy} onClick={() => void act(() => supportApi.rate(conversation.id, n))} aria-label={`${n} of 5`} className="rounded p-0.5 max-md:flex max-md:h-10 max-md:w-10 max-md:items-center max-md:justify-center text-muted-foreground hover:text-amber-500">
                  <Star className="h-4 w-4" />
                </button>
              ))}
            </div>
          )}
          {conversation.canReopen && (
            <button type="button" disabled={busy} onClick={() => void act(() => supportApi.reopen(conversation.id))} className="text-xs font-semibold text-primary hover:underline">
              Reopen this conversation
            </button>
          )}
          <p className="text-xs text-muted-foreground">Writing a new message starts a new conversation.</p>
        </div>
      )}

      {actionError && (
        <p className="border-t border-border px-4 py-2 text-xs text-destructive" role="alert">
          {actionError}
        </p>
      )}

      <footer className="space-y-2 border-t border-border px-3 py-3">
        <div className="flex flex-wrap gap-2">
          {(status === null || status === 'BOT' || status === 'RESOLVED') && (
            <button
              type="button"
              disabled={busy}
              aria-pressed={status !== 'BOT' ? wantPerson : undefined}
              onClick={() => (status === 'BOT' && conversation ? void act(() => supportApi.human(conversation.id)) : setWantPerson((v) => !v))}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium',
                wantPerson ? 'border-primary bg-primary/10 text-primary' : 'border-border text-foreground hover:bg-muted',
              )}
            >
              <User className="h-3.5 w-3.5" /> {status !== 'BOT' && wantPerson ? 'Your next message goes to a person' : 'Talk to a person'}
            </button>
          )}
          {conversation && ACTIVE.includes(conversation.status) && (
            <button type="button" disabled={busy} onClick={() => void act(() => supportApi.resolve(conversation.id))} className="rounded-full border border-border px-2.5 py-1 max-md:min-h-10 max-md:px-4 text-xs font-medium hover:bg-muted">
              My question is answered
            </button>
          )}
        </div>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label htmlFor="support-composer" className="sr-only">
            Message
          </label>
          <textarea
            id="support-composer"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={2}
            maxLength={SUPPORT_MESSAGE_MAX}
            placeholder="Describe what you need help with"
            className="min-h-[2.5rem] flex-1 resize-none rounded-xl border border-input bg-background px-3 py-2 max-md:text-base text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button type="submit" disabled={!draft.trim()} className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50" aria-label="Send">
            <Send className="h-4 w-4" />
          </button>
        </form>
      </footer>
    </section>
  );
}
