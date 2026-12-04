import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { assistantApi, type AssistantDraft, type AssistantFileReply } from '@/api/assistant';
import { Button } from '@/components/ui/button';
import { ArrowDown, ChevronLeft, History as HistoryIcon, Maximize2, Minimize2, PanelLeft, SquarePen, X } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { selectTurns, useAssistantStore } from '@/lib/assistant-store';
import { cn } from '@/lib/cn';
import { useAuthStore } from '@/store/authStore';
import { AssistantMark } from './AssistantMark';
import { ChatHistory, Composer, DraftCard, Greeting, MessageRow, ThinkingRow, fromWhatsApp } from './assistant-parts';

export { FormattedReply, fromWhatsApp } from './assistant-parts';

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
const isDocument = (name: string) => /\.(jpe?g|png|webp|pdf)$/i.test(name);

const newKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `ai-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]):not([type="hidden"]),[tabindex]:not([tabindex="-1"])';

type Failure = { message: string; question: string; chatId: string | null };

/**
 * The AI assistant. A button in the bottom-right corner opens it as a panel; the panel
 * can be expanded to full screen with a chat history sidebar, and back (the choice is
 * remembered). Questions go to the API as the signed-in user, so answers only use data
 * that user may see. It can draft changes (AI-1), shown as a card: nothing changes until
 * the user presses Approve, and the server re-checks their permission then.
 * A CSV or Excel file can be attached (AI-2): it is checked through Data import and
 * comes back as a card the same way. This works even when no AI provider is set up.
 * Photos and PDFs are read when the server has a provider that reads them (AI-3).
 */
export function AiAssistant() {
  const open = useAssistantStore((s) => s.open);
  const mode = useAssistantStore((s) => s.mode);
  const chats = useAssistantStore((s) => s.chats);
  const activeId = useAssistantStore((s) => s.activeId);
  const turns = useAssistantStore(selectTurns);
  const { setOpen, setMode, add, dropLast, newChat, selectChat, deleteChat } = useAssistantStore.getState();
  const firstName = useAuthStore((s) => s.user?.name?.trim().split(/\s+/)[0]);
  const fullscreen = mode === 'fullscreen';

  const [input, setInput] = useState('');
  const [failed, setFailed] = useState<Failure | null>(null);
  const [asking, setAsking] = useState<{ chatId: string; controller: AbortController } | null>(null);
  const [attaching, setAttaching] = useState<{ name: string; chatId: string } | null>(null);
  const [link, setLink] = useState<{ href: string; chatId: string } | null>(null);
  /** The panel shows the chat or the list of chats; full screen shows both. */
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [atBottom, setAtBottom] = useState(true);

  const sectionRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  /** Follow new messages only while the reader is at the bottom (or has just asked). */
  const stickRef = useRef(true);

  const status = useQuery({ queryKey: ['assistant', 'status'], queryFn: assistantApi.status, enabled: open, staleTime: 5 * 60_000, retry: false });
  const unavailable = status.data?.available === false;
  const readsDocuments = status.data?.readsDocuments === true;
  const queryClient = useQueryClient();
  const pending = useQuery({ queryKey: ['assistant', 'draft'], queryFn: assistantApi.draft, enabled: open && !unavailable, retry: false });
  const decide = useMutation({
    mutationFn: ({ id, how }: { id: string; how: 'approve' | 'cancel' }) => (how === 'approve' ? assistantApi.approve(id) : assistantApi.cancel(id)),
    onSuccess: (decision) => {
      // The outcome joins the chat (unsigned: shown, never sent back as history); the card goes.
      add({ role: 'assistant', text: fromWhatsApp(decision.reply) });
      void showDraft(null);
    },
    onError: (err) => setFailed({ message: getApiErrorMessage(err, 'That did not go through. Try again.'), question: '', chatId: activeId }),
  });
  /** The draft a reply brought: an older fetch still on its way must not overwrite it. */
  async function showDraft(draft: AssistantDraft | null) {
    await queryClient.cancelQueries({ queryKey: ['assistant', 'draft'] });
    queryClient.setQueryData(['assistant', 'draft'], draft);
  }
  const draftCard = pending.data && pending.data.status === 'WAITING_APPROVAL' ? pending.data : null;

  const busy = !!asking || !!attaching;
  const thinkingHere = asking && asking.chatId === activeId;
  const attachingHere = attaching && attaching.chatId === activeId;
  const linkHere = link && link.chatId === activeId ? link.href : null;
  const failedHere = failed && failed.chatId === activeId ? failed : null;
  const accept = readsDocuments ? `${ATTACH_ACCEPT},${DOCUMENT_ACCEPT}` : ATTACH_ACCEPT;

  const scrollToBottom = useCallback((smooth = false) => {
    const el = listRef.current;
    el?.scrollTo?.({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  // A different chat, or the assistant opening: start at its latest message.
  useEffect(() => {
    stickRef.current = true;
    setAtBottom(true);
  }, [activeId, open, mode, view]);

  useEffect(() => {
    if (stickRef.current) scrollToBottom();
  }, [turns.length, thinkingHere, attachingHere, draftCard?.id, failedHere, activeId, open, mode, view, scrollToBottom]);

  useEffect(() => {
    if (open && view === 'chat') inputRef.current?.focus();
  }, [open, mode, view, activeId]);

  // Full screen covers the page: the page behind must not scroll.
  useEffect(() => {
    if (!open || !fullscreen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open, fullscreen]);

  function close() {
    setOpen(false);
    setMobileSidebar(false);
    // Back to the button that opened it (it is not shown while full screen is open).
    requestAnimationFrame(() => launcherRef.current?.focus());
  }

  function startNewChat() {
    newChat();
    setFailed(null);
    setLink(null);
    setView('chat');
    setMobileSidebar(false);
  }

  function openChat(id: string) {
    selectChat(id);
    setFailed(null);
    setView('chat');
    setMobileSidebar(false);
  }

  async function send(question: string) {
    const text = question.trim();
    if (!text || busy || unavailable) return;
    const history = selectTurns(useAssistantStore.getState());
    setFailed(null);
    setLink(null);
    setInput('');
    const chatId = add({ role: 'user', text });
    const controller = new AbortController();
    setAsking({ chatId, controller });
    stickRef.current = true;
    try {
      const result = await assistantApi.ask(text, history, controller.signal);
      add({ role: 'assistant', text: result.reply, ...(result.sig ? { sig: result.sig } : {}) }, chatId);
      if (result.draft !== undefined) await showDraft(result.draft);
    } catch (err) {
      if (controller.signal.aborted) {
        // Stopped: the question goes back in the box to change or send again.
        const chat = useAssistantStore.getState().chats.find((c) => c.id === chatId);
        const last = chat?.turns[chat.turns.length - 1];
        if (last?.role === 'user' && last.text === text) dropLast(chatId);
        setInput((current) => current || text);
      } else {
        setFailed({ message: getApiErrorMessage(err, 'The assistant could not answer. Check your connection and try again.'), question: text, chatId });
      }
    } finally {
      setAsking(null);
    }
  }

  function stop() {
    asking?.controller.abort();
    inputRef.current?.focus();
  }

  /** An attached file: what the user typed goes with it as a note ("these are my suppliers"). */
  async function attach(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = '';
    if (!file || busy) return;
    if (!isSpreadsheet(file.name) && !(readsDocuments && isDocument(file.name))) {
      setFailed({
        message: readsDocuments ? 'Attach an Excel or CSV file, a photo (JPG, PNG, WebP) or a PDF.' : 'Attach an Excel or CSV file.',
        question: '',
        chatId: activeId,
      });
      return;
    }
    const note = input.trim().slice(0, 500);
    setInput('');
    setFailed(null);
    setLink(null);
    const chatId = add({ role: 'user', text: note ? `${note}\n(Attached ${file.name})` : `Attached ${file.name}` });
    setAttaching({ name: file.name, chatId });
    stickRef.current = true;
    try {
      const sent = await assistantApi.attachFile(file, note, newKey());
      if ('kind' in sent && sent.kind === 'document') {
        // A photo or PDF: the AI's answer joins the chat (signed answers can go back as history), with its card, if any.
        add({ role: 'assistant', text: sent.reply, ...(sent.sig ? { sig: sent.sig } : {}) }, chatId);
        if (sent.draft !== undefined) await showDraft(sent.draft);
        return;
      }
      let result = sent as AssistantFileReply;
      // The server waits a while on each call; a big file can take a few.
      for (let i = 0; result.status === 'checking' && result.importId && i < 20; i += 1) result = await assistantApi.fileProgress(result.importId);
      if (result.status === 'draft' && result.draft) {
        await showDraft(result.draft);
        add({ role: 'assistant', text: `I checked ${file.name}. Press Approve on the card to add it, or Cancel.` }, chatId);
      } else {
        add({ role: 'assistant', text: result.status === 'checking' ? `${file.name} is still being checked. You can follow it in Data import.` : result.reply }, chatId);
      }
      const href = result.link ?? (result.status === 'checking' && result.importId ? `/imports/${result.importId}` : null);
      setLink(href ? { href, chatId } : null);
    } catch (err) {
      setFailed({ message: getApiErrorMessage(err, 'The file could not be sent. Check your connection and try again.'), question: '', chatId });
    } finally {
      setAttaching(null);
    }
  }

  function retry() {
    if (!failed) return;
    if (!failed.question) return setFailed(null);
    // Drop the unanswered question; send() adds it again.
    const turnsNow = selectTurns(useAssistantStore.getState());
    const lastUser = turnsNow[turnsNow.length - 1];
    if (lastUser?.role === 'user' && lastUser.text === failed.question) dropLast();
    void send(failed.question);
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      if (mobileSidebar) setMobileSidebar(false);
      else if (!fullscreen && view === 'history') setView('chat');
      else close();
      return;
    }
    // Full screen is modal: keep Tab inside it.
    if (event.key === 'Tab' && fullscreen && sectionRef.current) {
      const nodes = [...sectionRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  const dropProps = {
    onDragOver: (event: DragEvent) => {
      if (!hasFiles(event) || busy) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (!sectionRef.current?.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      void attach(event.dataTransfer.files?.[0]);
    },
  };

  const iconButton = 'h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground';
  const historyProps = { chats, activeId, onSelect: openChat, onDelete: deleteChat };

  const messages = (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(event) => {
          const el = event.currentTarget;
          const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          stickRef.current = bottom;
          setAtBottom(bottom);
        }}
      >
        <div
          className={cn('mx-auto flex w-full flex-col gap-5 text-sm', fullscreen ? 'max-w-3xl px-4 py-8 sm:px-6 sm:text-[15px]' : 'px-4 py-4')}
          aria-live="polite"
        >
          {unavailable && (
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              The AI assistant isn’t set up yet. An administrator needs to add the AI provider key on the server. You can still attach a spreadsheet to import.
            </p>
          )}
          {!turns.length && (
            <Greeting
              name={firstName}
              wide={fullscreen}
              suggestions={ASSISTANT_SUGGESTIONS}
              readsDocuments={readsDocuments}
              disabled={unavailable || busy}
              onPick={(s) => void send(s)}
            />
          )}
          {turns.map((turn, i) => (
            <MessageRow key={`${activeId}-${i}`} turn={turn} last={i === turns.length - 1} />
          ))}
          {draftCard && (
            <DraftCard
              draft={draftCard}
              busy={decide.isPending ? (decide.variables?.how ?? null) : null}
              onApprove={() => decide.mutate({ id: draftCard.id, how: 'approve' })}
              onCancel={() => decide.mutate({ id: draftCard.id, how: 'cancel' })}
            />
          )}
          {linkHere && (
            <Link to={linkHere} onClick={() => setOpen(false)} className="ml-10 inline-block self-start text-xs font-medium text-primary underline underline-offset-2">
              {linkHere.startsWith('/imports/') ? 'Open this import' : 'Open Data import'}
            </Link>
          )}
          {attachingHere && <ThinkingRow label={`${isSpreadsheet(attaching.name) ? 'Checking' : 'Reading'} ${attaching.name}…`} />}
          {thinkingHere && <ThinkingRow label="Thinking…" />}
          {failedHere && (
            <div role="alert" className="ml-10 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {failedHere.message}{' '}
              <button type="button" className="font-medium underline" onClick={retry}>{failedHere.question ? 'Try again' : 'Dismiss'}</button>
            </div>
          )}
        </div>
      </div>
      {!atBottom && (
        <button
          type="button"
          onClick={() => {
            stickRef.current = true;
            scrollToBottom(true);
          }}
          className="absolute bottom-3 left-1/2 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-md transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Scroll to the latest message"
        >
          <ArrowDown className="h-4 w-4" />
        </button>
      )}
    </div>
  );

  const composer = (
    <div className={cn(fullscreen ? 'px-4 pb-4 sm:px-6' : 'border-t border-border p-3')}>
      <div className={cn(fullscreen && 'mx-auto max-w-3xl')}>
        <Composer
          inputRef={inputRef}
          fileRef={fileRef}
          value={input}
          onChange={setInput}
          onSubmit={() => void send(input)}
          onStop={stop}
          onPasteFile={(file) => void attach(file)}
          onPickFile={(file) => void attach(file)}
          accept={accept}
          asking={!!asking}
          busy={busy}
          unavailable={unavailable}
          readsDocuments={readsDocuments}
          wide={fullscreen}
        />
        <p className={cn('mt-2 text-[11px] text-muted-foreground', fullscreen && 'text-center')}>
          AI can make mistakes. It drafts changes for you to check; nothing changes until you press Approve.
        </p>
      </div>
    </div>
  );

  return (
    <div className="no-print">
      {open && (
        <section
          ref={sectionRef}
          role="dialog"
          aria-label="AI assistant"
          aria-modal={fullscreen ? true : undefined}
          data-testid="ai-assistant-panel"
          data-mode={mode}
          onKeyDown={onKeyDown}
          {...dropProps}
          className={cn(
            'fixed z-[60] flex overflow-hidden bg-card text-card-foreground',
            fullscreen
              ? 'inset-0 bg-background motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150'
              : 'inset-x-2 bottom-2 top-16 flex-col rounded-2xl border border-border shadow-2xl motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-3 motion-safe:duration-200 sm:inset-x-auto sm:bottom-20 sm:left-auto sm:right-5 sm:top-auto sm:h-[600px] sm:max-h-[calc(100vh-7rem)] sm:w-[400px]',
          )}
        >
          {fullscreen && (
            <>
              {mobileSidebar && <div className="fixed inset-0 z-10 bg-black/30 md:hidden" onClick={() => setMobileSidebar(false)} aria-hidden="true" />}
              <aside
                className={cn(
                  'z-20 w-72 shrink-0 flex-col border-r border-border bg-card md:w-64',
                  mobileSidebar ? 'fixed inset-y-0 left-0 flex shadow-xl' : 'hidden',
                  !sidebarHidden && 'md:static md:flex md:shadow-none',
                )}
                aria-label="Chats"
              >
                <div className="flex h-14 items-center justify-between gap-2 border-b border-border px-3">
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <AssistantMark size={20} className="text-primary" />
                    SoftdigitIMS Assistant
                  </span>
                  <Button type="button" variant="ghost" size="icon" className={cn(iconButton, 'md:hidden')} onClick={() => setMobileSidebar(false)} aria-label="Close chat list">
                    <X className="h-4 w-4" />
                  </Button>
                </div>
                <div className="p-2">
                  <Button type="button" variant="outline" className="w-full justify-start gap-2" onClick={startNewChat} disabled={!turns.length && !activeId}>
                    <SquarePen className="h-4 w-4" />Start a new chat
                  </Button>
                </div>
                <ChatHistory {...historyProps} />
              </aside>
            </>
          )}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header className={cn('flex shrink-0 items-center gap-1 border-b border-border', fullscreen ? 'h-14 px-2 sm:px-3' : 'px-3 py-2.5')}>
              {fullscreen ? (
                <>
                  <Button type="button" variant="ghost" size="icon" className={cn(iconButton, 'md:hidden')} onClick={() => setMobileSidebar(true)} aria-label="Show chats">
                    <PanelLeft className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={cn(iconButton, 'hidden md:inline-flex')}
                    onClick={() => setSidebarHidden((v) => !v)}
                    aria-label={sidebarHidden ? 'Show chats' : 'Hide chats'}
                    aria-expanded={!sidebarHidden}
                  >
                    <PanelLeft className="h-4 w-4" />
                  </Button>
                  <h2 className="ml-1 min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                    {activeId ? chats.find((c) => c.id === activeId)?.title : 'New chat'}
                  </h2>
                </>
              ) : view === 'history' ? (
                <>
                  <Button type="button" variant="ghost" size="icon" className={iconButton} onClick={() => setView('chat')} aria-label="Back to the chat">
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <h2 className="min-w-0 flex-1 text-sm font-semibold">Your chats</h2>
                </>
              ) : (
                <>
                  <span className="mr-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary dark:bg-primary/20">
                    <AssistantMark size={18} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-sm font-semibold leading-tight">SoftdigitIMS Assistant</h2>
                    <p className="truncate text-xs text-muted-foreground">Answers from your own data</p>
                  </div>
                </>
              )}
              {!fullscreen && view === 'chat' && (
                <Button type="button" variant="ghost" size="icon" className={iconButton} onClick={() => setView('history')} aria-label="Your chats" title="Your chats">
                  <HistoryIcon className="h-4 w-4" />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(iconButton, fullscreen && !sidebarHidden && 'md:hidden')}
                onClick={startNewChat}
                disabled={!turns.length && !activeId && view === 'chat'}
                aria-label="New chat"
                title="New chat"
              >
                <SquarePen className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={iconButton}
                onClick={() => {
                  setMode(fullscreen ? 'panel' : 'fullscreen');
                  setView('chat');
                  setMobileSidebar(false);
                }}
                aria-label={fullscreen ? 'Exit full screen' : 'Open full screen'}
                title={fullscreen ? 'Exit full screen' : 'Full screen'}
              >
                {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </Button>
              <Button type="button" variant="ghost" size="icon" className={iconButton} onClick={close} aria-label="Close AI assistant" title="Close (Esc)">
                <X className="h-4 w-4" />
              </Button>
            </header>

            {!fullscreen && view === 'history' ? <ChatHistory {...historyProps} /> : <>{messages}{composer}</>}
          </div>

          {dragging && (
            <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/50 bg-background/90 text-sm font-medium text-foreground">
              <AssistantMark size={28} className="text-primary" />
              Drop the file to attach it
              <span className="text-xs font-normal text-muted-foreground">{readsDocuments ? 'Excel or CSV, a photo or a PDF' : 'Excel or CSV'}</span>
            </div>
          )}
        </section>
      )}

      {!(open && fullscreen) && (
        <button
          ref={launcherRef}
          type="button"
          onClick={() => (open ? close() : setOpen(true))}
          aria-label={open ? 'Close AI assistant' : 'Open AI assistant'}
          aria-expanded={open}
          data-tour="ai-assistant"
          className="fixed bottom-5 right-5 z-40 flex h-12 items-center gap-2 rounded-full bg-primary pl-3.5 pr-4 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/25 transition hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 max-sm:pr-3.5"
        >
          {open ? <X className="h-5 w-5" /> : <AssistantMark size={22} />}
          <span className="hidden sm:inline">{open ? 'Close' : 'Ask AI'}</span>
        </button>
      )}
    </div>
  );
}
