import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  assistantApi,
  type AssistantDraft,
  type AssistantUsage,
  type FeedbackReason,
  type ReplyFeedback,
  type AssistantFileReply,
  type ChatDetail,
  type ChatFilter,
  type ChatMessage,
  type ChatPage,
  type ChatSummary,
  type DraftListEdit,
  type PhotoStage,
} from '@/api/assistant';
import { streamChatTurn, type StreamedChat } from '@/api/assistant-stream';
import { Button } from '@/components/ui/button';
import { ArrowDown, ChevronLeft, History as HistoryIcon, Loader2, Maximize2, Minimize2, PanelLeft, SquarePen, X } from '@/components/ui/icons';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAssistantStore } from '@/lib/assistant-store';
import { PhotoPrepError, preparePhoto, sortPicked } from '@/lib/photo-prep';
import { cn } from '@/lib/cn';
import { useSupportStore } from '@/lib/support-store';
import { useAuthStore } from '@/store/authStore';
import { AssistantMark } from './AssistantMark';
import { ChatHistory, ChatSkeleton, Composer, ConfirmDialog, DraftCard, Greeting, MessageRow, ThinkingRow, UsageBar, UsageNotice, UsageRing, WritingRow, resetDay, type MessageLike } from './assistant-parts';
import { editIn, useOptimisticMutation } from '@/lib/optimistic';

export { FormattedReply, fromWhatsApp } from './assistant-parts';

// The API answers these without using the AI (agent-platform/free-answers/data-shortcuts.service.ts and howto.ts):
// change the wording there too. AiAssistant.test.tsx pins them.
export const ASSISTANT_SUGGESTIONS = [
  'Which products are low on stock?',
  'How are sales this week?',
  'How do I receive stock from a supplier?',
  'Which invoices are unpaid?',
];

/** Spreadsheets the panel accepts (the same as Data import), and photos and PDFs when the server reads them (AI-3). */
export const ATTACH_ACCEPT = '.csv,.xlsx,.xls';
export const DOCUMENT_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,.pdf';
const isSpreadsheet = (name: string) => /\.(csv|xlsx|xls)$/i.test(name);

/** A UUID: the server needs one to name each question, so a retry never asks twice. */
export const newKey = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
};

const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]):not([type="hidden"]),[tabindex]:not([tabindex="-1"])';

export const chatsKey = (companyId: string | null | undefined) => ['assistant', 'chats', companyId ?? null] as const;
export const chatKey = (companyId: string | null | undefined, id: string | null) => ['assistant', 'chat', companyId ?? null, id] as const;
/** A search of the chat list: under the list's key, so refreshing the list refreshes searches too. */
const searchKey = (companyId: string | null | undefined, q: string, filter: ChatFilter = 'all') =>
  q || filter !== 'all' ? ([...chatsKey(companyId), q, filter] as const) : chatsKey(companyId);
/** The person's allowance does not depend on the company, but the cache is cleared per session anyway. */
export const usageKey = ['assistant', 'usage'] as const;

/** The question on its way, shown until the saved one replaces it. `chatId` null: it starts a new chat. */
type Inflight = {
  key: string;
  chatId: string | null;
  text: string;
  kind: 'text' | 'attachment';
  /** What the assistant is doing, while no reply text is showing. */
  label: string;
  controller?: AbortController;
  /** The reply so far, as it streams. */
  reply?: string;
  /** Where the server saved the question (from the stream's first event). */
  saved?: StreamedChat;
};
/** A question that got no answer: Try again sends it with the same key, so it is never asked twice. */
type Failure = { message: string; question: string; key: string | null; chatId: string | null };

function errorCode(err: unknown): string | undefined {
  const data = (err as { response?: { data?: { code?: string; error?: { code?: string } } } })?.response?.data;
  return data?.error?.code ?? data?.code;
}
const statusOf = (err: unknown) => (err as { response?: { status?: number } })?.response?.status;

/**
 * The AI assistant. A button in the bottom-right corner opens it as a panel; the panel can be expanded to full screen
 * with a chat history sidebar, and back (the choice is remembered). Chats are saved on the server, so they are there
 * after signing out and on other devices, until the user deletes them; nothing of them is kept in the browser.
 * Questions go to the API as the signed-in user, so answers only use data that user may see. It can draft changes
 * (AI-1), shown as a card: nothing changes until the user presses Approve, and the server re-checks their permission
 * then. A CSV or Excel file can be attached (AI-2), and photos and PDFs when the server reads them (AI-3).
 */
function stageLabel(stage: PhotoStage, what: string): string {
  const lines = stage.lines === undefined ? 'the' : String(stage.lines);
  const noun = stage.lines === 1 ? 'line' : 'lines';
  if (stage.step === 'matching') return `Matching ${lines} ${noun}…`;
  if (stage.step === 'checking') return `Checking ${lines} close ${stage.lines === 1 ? 'match' : 'matches'}…`;
  if (stage.step === 'answering') return `Preparing the answer…`;
  return `Reading ${what}…`;
}

export function AiAssistant() {
  const open = useAssistantStore((s) => s.open);
  const mode = useAssistantStore((s) => s.mode);
  const activeId = useAssistantStore((s) => s.activeId);
  const { setOpen, setMode, selectChat, newChat } = useAssistantStore.getState();
  const firstName = useAuthStore((s) => s.user?.name?.trim().split(/\s+/)[0]);
  const companyId = useAuthStore((s) => s.user?.companyId ?? null);
  const fullscreen = mode === 'fullscreen';
  const queryClient = useQueryClient();

  const [input, setInput] = useState('');
  const [failed, setFailed] = useState<Failure | null>(null);
  const [inflight, setInflight] = useState<Inflight | null>(null);
  const [link, setLink] = useState<{ href: string; chatId: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ChatSummary | null>(null);
  /** The panel shows the chat or the list of chats; full screen shows both. */
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [mobileSidebar, setMobileSidebar] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [search, setSearch] = useState('');
  const [chatFilter, setChatFilter] = useState<ChatFilter>('all');
  const [waText, setWaText] = useState('');
  const q = useDebouncedValue(search.trim(), 250);

  // A link to one chat (`?assistant=<chat id>`, from a WhatsApp reply or a notification) opens that chat here, each time the
  // address brings one, and is then cleaned from the address.
  const address = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const query = new URLSearchParams(address.search);
    const id = query.get('assistant');
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
    query.delete('assistant');
    navigate({ pathname: address.pathname, search: query.toString(), hash: address.hash }, { replace: true, state: address.state });
    // The link tells of something new in it.
    void queryClient.invalidateQueries({ queryKey: chatKey(companyId, id) });
    selectChat(id);
    setMode('fullscreen');
    setOpen(true);
  }, [address, navigate, queryClient, companyId, selectChat, setMode, setOpen]);

  const sectionRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  /** Follow new messages only while the reader is at the bottom (or has just asked). */
  const stickRef = useRef(true);

  // Asked before the panel is opened: a workspace with AI switched off shows no Ask AI button at all.
  const status = useQuery({ queryKey: ['assistant', 'status', companyId], queryFn: assistantApi.status, enabled: !!companyId, staleTime: 5 * 60_000, retry: false });
  const switchedOff = status.data?.switchedOff === true;
  useEffect(() => {
    useAssistantStore.getState().setSwitchedOff(switchedOff);
    if (switchedOff && open) setOpen(false);
  }, [switchedOff, open, setOpen]);
  const unavailable = status.data?.available === false;
  const readsDocuments = status.data?.readsDocuments === true;

  const usage = useQuery({ queryKey: usageKey, queryFn: assistantApi.usage, enabled: open && !unavailable, staleTime: 30_000, retry: false });
  const allowance: AssistantUsage | undefined = usage.data;
  const allowanceUsed = allowance?.state === 'reached';

  const chatList = useInfiniteQuery({
    queryKey: searchKey(companyId, q, chatFilter),
    queryFn: ({ pageParam }) => assistantApi.chats({ cursor: pageParam, q: q || undefined, source: chatFilter }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ChatPage) => last.nextCursor ?? undefined,
    enabled: open,
    retry: false,
  });
  const chats = chatList.data?.pages.flatMap((page) => page.chats) ?? [];

  const chat = useQuery({
    queryKey: chatKey(companyId, activeId),
    queryFn: () => assistantApi.chat(activeId!),
    enabled: open && !!activeId,
    retry: (count, err) => statusOf(err) !== 404 && count < 2,
    // A WhatsApp chat can change on the phone at any moment: kept fresh while it is open.
    refetchInterval: (query) => (query.state.data?.chat.source === 'whatsapp' ? 5_000 : false),
  });
  // A chat deleted on another device: back to a new chat.
  useEffect(() => {
    if (activeId && chat.isError && statusOf(chat.error) === 404) {
      newChat();
      void queryClient.invalidateQueries({ queryKey: chatsKey(companyId) });
    }
  }, [activeId, chat.isError, chat.error, newChat, queryClient, companyId]);

  const saved: ChatMessage[] = (activeId && chat.data?.messages) || [];
  const inflightHere = inflight && inflight.chatId === activeId ? inflight : null;
  const shown: MessageLike[] = inflightHere ? [...saved, { role: 'user', text: inflightHere.text, kind: inflightHere.kind }] : saved;
  const draft = activeId ? chat.data?.draft : null;
  // A list that stopped partway stays on screen, so it can be carried on.
  const draftCard = draft && (draft.status === 'WAITING_APPROVAL' || (draft.status === 'FAILED' && draft.list)) ? draft : null;
  // A chat held on WhatsApp is read here; to carry on with it, the person starts a new chat from it.
  const readOnly = !!activeId && !!chat.data?.chat.readOnly;
  const title = activeId ? (chat.data?.chat.title ?? chats.find((c) => c.id === activeId)?.title ?? '') : 'New chat';

  const busy = !!inflight;
  /** Questions wait for next month once the allowance is used; files can still be imported. */
  const blocked = allowanceUsed && allowance ? `AI allowance used up until ${resetDay(allowance.resetsAt)}` : null;
  const linkHere = link && link.chatId === activeId ? link.href : null;
  const failedHere = failed && failed.chatId === activeId ? failed : null;
  const accept = readsDocuments ? `${ATTACH_ACCEPT},${DOCUMENT_ACCEPT}` : ATTACH_ACCEPT;

  /** A saved turn (question and reply) into the chat's cache, replacing what that turn had before. */
  const putTurn = useCallback(
    (chatId: string, chatInfo: { id: string; title: string }, messages: Array<ChatMessage | null | undefined>, draftNow?: AssistantDraft | null) => {
      const fresh = messages.filter((m): m is ChatMessage => !!m);
      const turnIds = new Set(fresh.map((m) => m.turnId).filter(Boolean));
      queryClient.setQueryData<ChatDetail>(chatKey(companyId, chatId), (old) => ({
        chat: chatInfo,
        messages: [...(old?.messages ?? []).filter((m) => !(m.turnId && turnIds.has(m.turnId))), ...fresh],
        draft: draftNow === undefined ? (old?.draft ?? null) : draftNow,
      }));
      // Newest first in the list, with the title the server gave it.
      queryClient.setQueryData<InfiniteData<ChatPage, string | undefined>>(chatsKey(companyId), (old) => {
        if (!old) return old;
        const entry: ChatSummary = { id: chatInfo.id, title: chatInfo.title, updatedAt: new Date().toISOString() };
        const pages = old.pages.map((page, i) => ({ ...page, chats: [...(i === 0 ? [entry] : []), ...page.chats.filter((c) => c.id !== chatInfo.id)] }));
        return { ...old, pages };
      });
      // A list fetch that started before this turn would bring back the old list (a first load is not cancelled by
      // invalidating, only joined): cancel it and fetch again.
      const listKey = chatsKey(companyId);
      void queryClient.cancelQueries({ queryKey: listKey }).then(() => queryClient.invalidateQueries({ queryKey: listKey }));
    },
    [queryClient, companyId],
  );

  /** The chat a question started on: a new chat becomes the open one, unless the user has moved on meanwhile. */
  function settleInto(startedIn: string | null, chatId: string) {
    if (startedIn === null && useAssistantStore.getState().activeId === null) selectChat(chatId);
  }

  const scrollToBottom = useCallback((smooth = false) => {
    const el = listRef.current;
    el?.scrollTo?.({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  // A different chat, or the assistant opening: start at its latest message.
  useEffect(() => {
    stickRef.current = true;
    setAtBottom(true);
  }, [activeId, open, mode, view]);

  const waiting = !!inflightHere;
  const writtenSoFar = inflightHere?.reply?.length ?? 0;
  useEffect(() => {
    if (stickRef.current) scrollToBottom();
  }, [shown.length, waiting, writtenSoFar, draftCard?.id, failedHere, activeId, open, mode, view, chat.isSuccess, scrollToBottom]);

  useEffect(() => {
    if (open && view === 'chat' && !confirmDelete) inputRef.current?.focus();
  }, [open, mode, view, activeId, confirmDelete]);

  // The support chat shares the bottom-right corner: opening the assistant closes it.
  useEffect(() => {
    if (open && useSupportStore.getState().open) useSupportStore.getState().setOpen(false);
  }, [open]);

  // Full screen covers the page: the page behind must not scroll.
  useEffect(() => {
    if (!open || !fullscreen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open, fullscreen]);

  const decide = useMutation({
    mutationFn: ({ id, how }: { id: string; how: 'approve' | 'cancel' | 'retry'; chatId: string }) =>
      how === 'approve' ? assistantApi.approve(id) : how === 'retry' ? assistantApi.retry(id) : assistantApi.cancel(id),
    onSuccess: (decision, { chatId }) => {
      const info = queryClient.getQueryData<ChatDetail>(chatKey(companyId, chatId))?.chat ?? { id: chatId, title };
      putTurn(chatId, info, [decision.message], null);
      void queryClient.invalidateQueries({ queryKey: chatKey(companyId, chatId) });
    },
    onError: (err, { chatId }) => {
      setFailed({ message: getApiErrorMessage(err, 'That did not go through. Try again.'), question: '', key: null, chatId });
      // A list that stopped or changed: show it as it is now.
      void queryClient.invalidateQueries({ queryKey: chatKey(companyId, chatId) });
    },
  });

  /** A change to the lines of a draft made from a photo: saved at once, no AI call. The card shows the list as the server now has it. */
  const editList = useMutation({
    mutationFn: ({ id, version, edits }: { id: string; version: number; edits: DraftListEdit[]; chatId: string }) => assistantApi.editList(id, version, edits),
    onSuccess: (updated, { chatId }) => {
      queryClient.setQueryData<ChatDetail>(chatKey(companyId, chatId), (old) => (old ? { ...old, draft: updated } : old));
    },
    onError: (err, { chatId }) => {
      toast.error(getApiErrorMessage(err, 'That change did not go through. The list is shown as it is now.'));
      void queryClient.invalidateQueries({ queryKey: chatKey(companyId, chatId) });
    },
  });

  /** Changes the chats in every loaded page of the sidebar. */
  const pageChats = (change: (chats: ChatSummary[]) => ChatSummary[]) =>
    editIn<InfiniteData<ChatPage, string | undefined>>(chatsKey(companyId), (old) => ({ ...old, pages: old.pages.map((page) => ({ ...page, chats: change(page.chats) })) }));

  const remove = useOptimisticMutation({
    mutationFn: (target: ChatSummary) => assistantApi.deleteChat(target.id),
    optimistic: (target) => pageChats((chats) => chats.filter((c) => c.id !== target.id)),
    onSuccess: (_void, target) => {
      setConfirmDelete(null);
      if (useAssistantStore.getState().activeId === target.id) newChat();
      queryClient.removeQueries({ queryKey: chatKey(companyId, target.id) });
      queryClient.setQueryData<InfiniteData<ChatPage, string | undefined>>(chatsKey(companyId), (old) =>
        old ? { ...old, pages: old.pages.map((page) => ({ ...page, chats: page.chats.filter((c) => c.id !== target.id) })) } : old,
      );
      void queryClient.invalidateQueries({ queryKey: chatsKey(companyId) });
      toast.success('Chat deleted');
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The chat could not be deleted. Try again.')),
  });

  const rename = useOptimisticMutation({
    refetch: false,
    mutationFn: ({ chat, title }: { chat: ChatSummary; title: string }) => assistantApi.renameChat(chat.id, title),
    optimistic: ({ chat, title }) => [
      ...pageChats((chats) => chats.map((c) => (c.id === chat.id ? { ...c, title } : c))),
      ...editIn<ChatDetail>(chatKey(companyId, chat.id), (old) => ({ ...old, chat: { ...old.chat, title } })),
    ],
    onSuccess: (saved) => {
      queryClient.setQueryData<ChatDetail>(chatKey(companyId, saved.id), (old) => (old ? { ...old, chat: { ...old.chat, title: saved.title } } : old));
      queryClient.setQueriesData<InfiniteData<ChatPage, string | undefined>>({ queryKey: chatsKey(companyId) }, (old) =>
        old ? { ...old, pages: old.pages.map((page) => ({ ...page, chats: page.chats.map((c) => (c.id === saved.id ? { ...c, title: saved.title } : c)) })) } : old,
      );
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The chat could not be renamed. Try again.')),
  });

  /** A thumbs up or down, shown at once; put back if the server says no. */
  const rate = useOptimisticMutation({
    refetch: false,
    mutationFn: ({ messageId, value, reason }: { chatId: string; messageId: string; value: ReplyFeedback['value'] | null; reason?: FeedbackReason }) =>
      assistantApi.feedback(messageId, value, reason),
    optimistic: ({ chatId, messageId, value, reason }) =>
      editIn<ChatDetail>(chatKey(companyId, chatId), (old) => ({
        ...old,
        messages: old.messages.map((m) => (m.id === messageId ? { ...m, feedback: value ? { value, reason: reason ?? null } : null } : m)),
      })),
    onError: (err) => toast.error(getApiErrorMessage(err, 'Your feedback could not be saved. Try again.')),
  });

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

  const sendToWhatsApp = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => assistantApi.sendToWhatsApp(id, text),
    onSuccess: (_sent, { id }) => {
      setWaText('');
      void queryClient.invalidateQueries({ queryKey: chatKey(companyId, id) });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, 'That message could not be sent. Try again.'));
      if (activeId) void queryClient.invalidateQueries({ queryKey: chatKey(companyId, activeId) });
    },
  });

  const continueChat = useMutation({
    mutationFn: (id: string) => assistantApi.continueChat(id),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: chatsKey(companyId) });
      selectChat(created.id);
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'That chat could not be continued. Try again.')),
  });

  function openChat(id: string) {
    selectChat(id);
    setFailed(null);
    setView('chat');
    setMobileSidebar(false);
  }

  /** Asks in the open chat (or `retryOf`'s chat, with its key). */
  async function send(question: string, retryOf?: Failure) {
    const text = question.trim();
    if (!text || busy || unavailable || blocked) return;
    const chatId = retryOf ? retryOf.chatId : activeId;
    const key = retryOf?.key ?? newKey();
    const controller = new AbortController();
    setFailed(null);
    setLink(null);
    setInput('');
    setInflight({ key, chatId, text, kind: 'text', label: 'Thinking…', controller, reply: '' });
    stickRef.current = true;
    // Only this question's updates: a later question replaces the inflight entry.
    const update = (change: (current: Inflight) => Inflight) => setInflight((current) => (current?.key === key ? change(current) : current));
    let saved: StreamedChat | undefined;
    let shownText = '';
    try {
      const result = await streamChatTurn(
        { chatId, clientKey: key, message: text },
        {
          onChat: (info) => {
            saved = info;
            update((current) => ({ ...current, saved: info }));
          },
          onDelta: (delta) => {
            shownText += delta;
            update((current) => ({ ...current, reply: (current.reply ?? '') + delta }));
          },
          onStatus: (label) => update((current) => ({ ...current, label })),
          onReset: () => {
            shownText = '';
            update((current) => ({ ...current, reply: '' }));
          },
        },
        controller.signal,
      );
      putTurn(result.chat.id, result.chat, [result.userMessage, result.message], result.draft);
      if (result.usage) queryClient.setQueryData(usageKey, result.usage);
      settleInto(chatId, result.chat.id);
    } catch (err) {
      // What the turn used is counted either way.
      void queryClient.invalidateQueries({ queryKey: usageKey });
      if (controller.signal.aborted) {
        if (saved) {
          // Stopped while writing: the server keeps what was shown as a stopped reply. Show it now; the saved copy
          // replaces it once the server has written it.
          const stoppedIn = saved;
          const now = new Date().toISOString();
          const message = (role: 'user' | 'assistant', id: string, body: string): ChatMessage => ({
            id,
            role,
            kind: 'text',
            text: body,
            outcome: role === 'user' ? 'complete' : 'stopped',
            turnId: stoppedIn.turnId,
            createdAt: now,
          });
          putTurn(stoppedIn.chatId, { id: stoppedIn.chatId, title: stoppedIn.title }, [
            message('user', stoppedIn.userMessageId ?? `local-${key}`, text),
            shownText.trim() ? message('assistant', `stopped-${key}`, shownText.trim()) : null,
          ]);
          settleInto(chatId, stoppedIn.chatId);
          window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: chatKey(companyId, stoppedIn.chatId) }), 1500);
        }
        // Nothing written yet: the question goes back in the box.
        if (!shownText.trim()) setInput((current) => current || text);
        if (chatId) void queryClient.invalidateQueries({ queryKey: chatKey(companyId, chatId) });
        void queryClient.invalidateQueries({ queryKey: chatsKey(companyId) });
      } else if (statusOf(err) === 409 && errorCode(err) === 'TURN_IN_PROGRESS') {
        setFailed({ message: 'That question is still being answered. Try again in a moment to see the answer.', question: text, key, chatId });
      } else {
        // A failure after the question was saved belongs to the chat it was saved in.
        const failedIn = chatId ?? saved?.chatId ?? null;
        if (saved && failedIn !== chatId) settleInto(chatId, failedIn!);
        if (saved) void queryClient.invalidateQueries({ queryKey: chatKey(companyId, saved.chatId) });
        setFailed({ message: getApiErrorMessage(err, 'The assistant could not answer. Check your connection and try again.'), question: text, key, chatId: failedIn });
      }
    } finally {
      setInflight(null);
    }
  }

  function stop() {
    inflight?.controller?.abort();
    inputRef.current?.focus();
  }

  /**
   * Attached files: what the user typed goes with them as a note ("these are my suppliers", "make a PO"). A spreadsheet
   * goes on its own to the importer; photos or a PDF (up to four, the pages of one paper) are read together by the AI.
   */
  async function attach(picked: File[] | undefined) {
    if (fileRef.current) fileRef.current.value = '';
    if (!picked?.length || busy) return;
    const sorted = sortPicked(picked, { readsDocuments, isSpreadsheet });
    if (sorted.kind === 'refused') {
      if (sorted.message) setFailed({ message: sorted.message, question: '', key: null, chatId: activeId });
      return;
    }
    const note = input.trim().slice(0, 500);
    const chatId = activeId;
    const key = newKey();
    setInput('');
    setFailed(null);
    setLink(null);
    stickRef.current = true;
    const photos = sorted.kind === 'photos' ? sorted.files : null;
    const sheet = sorted.kind === 'spreadsheet' ? sorted.file : null;
    const what = photos && photos.length > 1 ? `${photos.length} photos` : (photos?.[0] ?? sheet)!.name;
    setInflight({
      key,
      chatId,
      text: note || `Attached ${what}`,
      kind: 'attachment',
      label: `${sorted.kind === 'spreadsheet' ? 'Checking' : 'Reading'} ${what}…`,
    });
    // While the photos are read, the line under them says how far it has got.
    const watching = photos
      ? window.setInterval(() => {
          assistantApi
            .photoProgress(key)
            .then((stage) => {
              if (stage) setInflight((current) => (current?.key === key ? { ...current, label: stageLabel(stage, what) } : current));
            })
            .catch(() => undefined);
        }, 1_500)
      : null;
    try {
      const sent = photos
        ? await assistantApi.attachPhotos(await Promise.all(photos.map(preparePhoto)), note, key, { chatId })
        : await assistantApi.attachFile(sheet!, note, key, { chatId });
      const savedIn = sent.chat?.id ?? null;
      if (sent.chat) putTurn(sent.chat.id, sent.chat, [sent.userMessage, sent.message], 'draft' in sent ? sent.draft : undefined);
      if (savedIn) settleInto(chatId, savedIn);
      if ('kind' in sent && sent.kind === 'document') return;
      let result = sent as AssistantFileReply;
      // The server waits a while on each call; a big file can take a few. It updates the chat's line as it goes.
      for (let i = 0; result.status === 'checking' && result.importId && i < 20; i += 1) result = await assistantApi.fileProgress(result.importId, savedIn ?? undefined);
      if (savedIn) {
        if (result.draft !== undefined) {
          queryClient.setQueryData<ChatDetail>(chatKey(companyId, savedIn), (old) => (old ? { ...old, draft: result.draft ?? null } : old));
        }
        void queryClient.invalidateQueries({ queryKey: chatKey(companyId, savedIn) });
      }
      const href = result.link ?? (result.status === 'checking' && result.importId ? `/imports/${result.importId}` : null);
      if (href && savedIn) setLink({ href, chatId: savedIn });
    } catch (err) {
      setFailed({
        message: err instanceof PhotoPrepError ? err.message : getApiErrorMessage(err, 'The file could not be sent. Check your connection and try again.'),
        question: '',
        key: null,
        chatId,
      });
    } finally {
      if (watching !== null) window.clearInterval(watching);
      // Photos and PDFs are read by the AI, which counts towards the allowance.
      if (photos) void queryClient.invalidateQueries({ queryKey: usageKey });
      setInflight(null);
    }
  }

  function retry() {
    if (!failed) return;
    if (!failed.question) return setFailed(null);
    void send(failed.question, failed);
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      if (confirmDelete) setConfirmDelete(null);
      else if (mobileSidebar) setMobileSidebar(false);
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
      void attach(Array.from(event.dataTransfer.files ?? []));
    },
  };

  const iconButton = 'h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground';
  const historyProps = {
    chats,
    activeId,
    onSelect: openChat,
    onDelete: setConfirmDelete,
    onRename: (target: ChatSummary, newTitle: string) => rename.mutateAsync({ chat: target, title: newTitle }),
    query: search,
    onQueryChange: setSearch,
    filter: chatFilter,
    onFilterChange: setChatFilter,
    loading: chatList.isLoading,
    error: chatList.isError,
    onRetry: () => void chatList.refetch(),
    hasMore: chatList.hasNextPage,
    loadingMore: chatList.isFetchingNextPage,
    onLoadMore: () => void chatList.fetchNextPage(),
  };
  const loadingChat = !!activeId && chat.isLoading;
  const chatFailed = !!activeId && chat.isError && statusOf(chat.error) !== 404;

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
          aria-busy={loadingChat || undefined}
        >
          {unavailable && (
            <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              The AI assistant isn’t set up yet. An administrator needs to add the AI provider key on the server. You can still attach a spreadsheet to import.
            </p>
          )}
          {!activeId && !inflightHere && (
            <Greeting
              name={firstName}
              wide={fullscreen}
              suggestions={ASSISTANT_SUGGESTIONS}
              readsDocuments={readsDocuments}
              disabled={unavailable || busy || !!blocked}
              onPick={(s) => void send(s)}
            />
          )}
          {loadingChat && <ChatSkeleton />}
          {chatFailed && (
            <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              This chat could not be loaded.{' '}
              <button type="button" className="font-medium underline" onClick={() => void chat.refetch()}>Try again</button>
            </div>
          )}
          {shown.map((turn, i) => {
            const savedReply = 'id' in turn && typeof turn.id === 'string' ? (turn as ChatMessage) : null;
            const ratable = !!savedReply && !!activeId && savedReply.role === 'assistant' && savedReply.kind === 'text' && savedReply.outcome === 'complete' && !savedReply.id.startsWith('stopped-');
            return (
              <MessageRow
                key={savedReply ? savedReply.id : `inflight-${i}`}
                turn={turn}
                last={i === shown.length - 1}
                feedback={savedReply?.feedback ?? null}
                onFeedback={ratable ? (value, reason) => rate.mutate({ chatId: activeId!, messageId: savedReply!.id, value, reason }) : undefined}
              />
            );
          })}
          {draftCard && activeId && (
            <DraftCard
              draft={draftCard}
              busy={decide.isPending ? (decide.variables?.how ?? null) : null}
              saving={editList.isPending}
              onApprove={() => decide.mutate({ id: draftCard.id, how: 'approve', chatId: activeId })}
              onCancel={() => decide.mutate({ id: draftCard.id, how: 'cancel', chatId: activeId })}
              onRetry={() => decide.mutate({ id: draftCard.id, how: 'retry', chatId: activeId })}
              onEdit={draftCard.list ? (edits) => editList.mutate({ id: draftCard.id, version: draftCard.list!.version, edits, chatId: activeId }) : undefined}
            />
          )}
          {linkHere && (
            <Link to={linkHere} onClick={() => setOpen(false)} className="ml-10 inline-block self-start text-xs font-medium text-primary underline underline-offset-2">
              {linkHere.startsWith('/imports/') ? 'Open this import' : 'Open Data import'}
            </Link>
          )}
          {inflightHere?.reply ? <WritingRow text={inflightHere.reply} /> : inflightHere && <ThinkingRow label={inflightHere.label} />}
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

  const replyUntil = readOnly ? (chat.data?.whatsapp?.replyUntil ?? null) : null;
  const sendWa = () => {
    const text = waText.trim();
    if (activeId && text && !sendToWhatsApp.isPending) sendToWhatsApp.mutate({ id: activeId, text });
  };
  const composer = readOnly ? (
    <div className={cn(fullscreen ? 'px-4 pb-4 sm:px-6' : 'border-t border-border p-3')}>
      <div className={cn('space-y-2', fullscreen && 'mx-auto max-w-3xl')}>
        {replyUntil ? (
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              sendWa();
            }}
          >
            <textarea
              value={waText}
              onChange={(event) => setWaText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  sendWa();
                }
              }}
              rows={1}
              maxLength={2000}
              placeholder="Message on WhatsApp…"
              aria-label="Message on WhatsApp"
              className="min-h-[38px] flex-1 resize-none rounded-xl border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:border-primary/40 focus:ring-2 focus:ring-primary/15"
            />
            <Button type="submit" size="sm" disabled={!waText.trim() || sendToWhatsApp.isPending}>
              {sendToWhatsApp.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Send
            </Button>
          </form>
        ) : null}
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/40 px-3 py-2.5">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            {replyUntil
              ? 'This chat is on WhatsApp. What you send here is answered on your phone too.'
              : 'This chat is on WhatsApp. WhatsApp only lets us answer within 24 hours of your last WhatsApp message, so send a message on WhatsApp first, or continue here.'}
          </p>
          <Button type="button" size="sm" variant={replyUntil ? 'outline' : 'default'} disabled={continueChat.isPending} onClick={() => activeId && continueChat.mutate(activeId)}>
            {continueChat.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Continue in a new chat
          </Button>
        </div>
      </div>
    </div>
  ) : (
    <div className={cn(fullscreen ? 'px-4 pb-4 sm:px-6' : 'border-t border-border p-3')}>
      <div className={cn(fullscreen && 'mx-auto max-w-3xl')}>
        {allowance && <UsageNotice usage={allowance} />}
        <Composer
          inputRef={inputRef}
          fileRef={fileRef}
          value={input}
          onChange={setInput}
          onSubmit={() => void send(input)}
          onStop={stop}
          onPasteFile={(files) => void attach(files)}
          onPickFile={(files) => void attach(files)}
          accept={accept}
          asking={!!inflight?.controller}
          busy={busy}
          unavailable={unavailable}
          readsDocuments={readsDocuments}
          wide={fullscreen}
          blocked={blocked}
        />
        <p className={cn('mt-2 text-[11px] text-muted-foreground', fullscreen && 'text-center')}>
          AI can make mistakes. It drafts changes for you to check; nothing changes until you press Approve.
        </p>
      </div>
    </div>
  );

  if (switchedOff) return null;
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
                  <Button type="button" variant="outline" className="w-full justify-start gap-2" onClick={startNewChat} disabled={!activeId && !inflightHere}>
                    <SquarePen className="h-4 w-4" />Start a new chat
                  </Button>
                </div>
                <ChatHistory {...historyProps} />
                {allowance && (
                  <div className="border-t border-border pb-1">
                    <UsageBar usage={allowance} />
                  </div>
                )}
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
                  <h2 className="ml-1 min-w-0 flex-1 truncate text-sm font-medium text-foreground">{title}</h2>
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
                    <p className="truncate text-xs text-muted-foreground">{activeId && title ? title : 'Answers from your own data'}</p>
                  </div>
                </>
              )}
              {/* The full-screen sidebar shows the allowance as a bar; the ring stands in when the sidebar is hidden. */}
              {allowance && <UsageRing usage={allowance} className={cn(fullscreen && !sidebarHidden && 'md:hidden')} />}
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
                disabled={!activeId && !inflightHere && view === 'chat'}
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

          {confirmDelete && (
            <ConfirmDialog
              title="Delete this chat?"
              body={
                <>
                  <p>“{confirmDelete.title}” and its messages will be deleted for good, on every device. A draft waiting in it is cancelled.</p>
                  <p>Changes you already approved, and files imported through Data import, stay.</p>
                </>
              }
              confirmLabel="Delete chat"
              busy={remove.isPending}
              onConfirm={() => remove.mutate(confirmDelete)}
              onCancel={() => setConfirmDelete(null)}
            />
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
          className="m-lift fixed bottom-5 right-5 z-40 flex h-12 items-center gap-2 rounded-full bg-primary pl-3.5 pr-4 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/25 transition hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 max-sm:pr-3.5"
        >
          {open ? <X className="h-5 w-5" /> : <AssistantMark size={22} />}
          <span className="hidden sm:inline">{open ? 'Close' : 'Ask AI'}</span>
        </button>
      )}
    </div>
  );
}
