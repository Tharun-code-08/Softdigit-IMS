import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { api } from '@/api/client';
import { showToast } from '@/components/Toast';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { getApiErrorMessage } from '@/lib/api-error';
import { afterListEdit, fieldValuesBody, mergeMissing, stillAsked } from '@/lib/assistant-fields';
import { CARD_WORDS, CHAT_WORDS, REVIEW_WORDS } from '@/lib/assistant-words';
import { assistantKeys, fetchChat, fetchChats, fetchProgress, fetchStatus, fetchUsage, STATUS_MS, USAGE_MS } from '@/lib/assistant-read';
import { readChatPage, type ChatFilter } from '@/lib/chat-list';
import { unwrapData } from '@/lib/envelope';
import type { ListEdit } from '@/lib/list-draft';
import { isOnline } from '@/lib/network';
import { forgetChat, sendPapers } from '@/lib/send-papers';
import {
  isDraftOver,
  type AssistantDecision,
  type AssistantDraft,
  type ChatDetail,
  type ChatPage,
  type ChatSummary,
  type ChatTurnReply,
  type ReplyFeedback,
  type ReportReason,
} from '@/lib/assistant';
import {
  checkDecision,
  classifySendError,
  hasLivePending,
  mergeTurn,
  POLL_MS,
  runTurn,
  SEND_TIMEOUT_MS,
  type LostDecision,
  type Outgoing,
} from '@/lib/assistant-turn';
import { assistantGeneration, useAssistantStore } from '@/store/assistantStore';
import { useAuthStore } from '@/store/authStore';
import { COPY_PARTS } from '@/lib/work-copy';
import { workCopy } from '@/lib/work-copy-store';

export { assistantKeys } from '@/lib/assistant-read';

const useCompanyId = () => useAuthStore((s) => s.user?.companyId ?? null);
const currentCompanyId = () => useAuthStore.getState().user?.companyId ?? null;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The messages before the oldest one on screen. */
export const fetchOlderMessages = async (chatId: string, before: string) =>
  unwrapData<ChatDetail>((await api.get(`/assistant/chats/${chatId}`, { params: { before } })).data);

/**
 * Whether Ask AI answers, and whether it is switched off for this workspace. Asked again every 5 minutes, while a page that shows it is in front.
 * `passive`: without that timer, for the button that stands on every page. An old answer is then asked for anew when the app or another page comes
 * to the front (lib/query-lifecycle).
 */
export function useAssistantStatus({ passive = false, enabled = true }: { passive?: boolean; enabled?: boolean } = {}) {
  const companyId = useCompanyId();
  const key = assistantKeys.status(companyId);
  return useQuery({
    queryKey: key,
    enabled,
    subscribed: useInFront(key),
    staleTime: STATUS_MS,
    refetchInterval: passive ? false : STATUS_MS,
    retry: false,
    queryFn: fetchStatus,
  });
}

export function useAssistantUsage(enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: assistantKeys.usage(companyId),
    enabled,
    subscribed: useInFront(assistantKeys.usage(companyId)),
    staleTime: USAGE_MS,
    retry: false,
    queryFn: fetchUsage,
  });
}

/** The latest saved chats made in the app or on the website. */
export function useAssistantChats(enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: assistantKeys.chats(companyId), enabled, subscribed: useInFront(assistantKeys.chats(companyId)), staleTime: 30_000, queryFn: fetchChats });
}

/** Every saved chat, with the search and the filter done by the server, which also says how many come at a time. */
export function useChatList(source: ChatFilter, search = '') {
  const companyId = useCompanyId();
  return usePagedList<ChatSummary>({
    queryKey: [...assistantKeys.chats(companyId), 'list', source, search],
    path: '/assistant/chats',
    params: { source, q: search },
    sizeParam: null,
    map: (raw) => raw as ChatSummary,
    read: readChatPage,
    rowId: (chat) => chat.id,
    staleTime: 0,
  });
}

/** The name of a chat as it is now. */
export const readChatTitle = async (chatId: string): Promise<string> => (await fetchChat(chatId)).chat.title;

export function useRenameChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ chatId, title }: { chatId: string; title: string }) => {
      await api.patch(`/assistant/chats/${chatId}`, { title });
    },
    onSuccess: (_data, { chatId, title }) => {
      const companyId = currentCompanyId();
      qc.setQueryData<ChatDetail>(assistantKeys.chat(companyId, chatId), (old) => (old ? { ...old, chat: { ...old.chat, title } } : old));
      void qc.invalidateQueries({ queryKey: assistantKeys.chats(companyId) });
    },
  });
}

export function useDeleteChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (chatId: string) => {
      await api.delete(`/assistant/chats/${chatId}`);
    },
    onSuccess: (_data, chatId) => {
      if (useAssistantStore.getState().activeId === chatId) useAssistantStore.getState().openChat(null);
      const companyId = currentCompanyId();
      qc.removeQueries({ queryKey: assistantKeys.chat(companyId, chatId) });
      void forgetChat(chatId).catch(() => undefined);
      // The waiting draft may have gone with the chat.
      void qc.invalidateQueries({ queryKey: ['assistant', 'chat', companyId] });
      void qc.invalidateQueries({ queryKey: assistantKeys.chats(companyId) });
    },
  });
}

/** Starts an app chat from a WhatsApp chat; the WhatsApp chat is not changed. */
export function useContinueChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (chatId: string) => unwrapData<{ id: string; title: string }>((await api.post(`/assistant/chats/${chatId}/continue`)).data),
    onSuccess: () => void qc.invalidateQueries({ queryKey: assistantKeys.chats(currentCompanyId()) }),
  });
}

/** One saved chat; looked at again every few seconds while a question is being answered or a draft is being saved, as long as a page that shows it is in front. */
export function useAssistantChat(chatId: string | null, enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: assistantKeys.chat(companyId, chatId),
    enabled: enabled && !!chatId,
    // Without its key, as it is always read anew in front, and must not go on asking behind another page.
    subscribed: useInFront(),
    staleTime: 0,
    // A chat deleted elsewhere is not asked for again.
    retry: (count, err: unknown) => (err as { response?: { status?: number } } | null)?.response?.status !== 404 && count < 2,
    queryFn: () => fetchChat(chatId!),
    refetchInterval: (query) => (hasLivePending(query.state.data?.messages, Date.now()) || query.state.data?.draft?.status === 'RUNNING' ? POLL_MS : false),
  });
}

/** Waits until the chat is the page that somebody looks at. False once it is closed, also by a sign-out. */
function whenChatInFront(): Promise<boolean> {
  return new Promise((resolve) => {
    const stops: (() => void)[] = [];
    let isOver = false;
    const look = () => {
      const { chatPage } = useAssistantStore.getState();
      if (isOver || chatPage === 'below' || (chatPage === 'front' && AppState.currentState !== 'active')) return;
      isOver = true;
      stops.forEach((stop) => stop());
      resolve(chatPage === 'front');
    };
    const subscription = AppState.addEventListener('change', look);
    stops.push(useAssistantStore.subscribe(look), () => subscription.remove());
    look();
  });
}

/** Sends the question and follows it to a saved answer. Runs on if the screen is closed. A paper can have waited for it, and goes then. */
async function follow(qc: QueryClient, turn: Outgoing): Promise<void> {
  await followOne(qc, turn);
  void sendPapers().catch(() => undefined);
}

/** Nothing was answered: it was stopped before, or while it still waited its turn. */
const isLeftBare = ({ status, reason, message }: ChatTurnReply): boolean => reason === 'busy' || (status === 'stopped' && !message?.text.trim());

async function followOne(qc: QueryClient, turn: Outgoing): Promise<void> {
  const companyId = currentCompanyId();
  const generation = assistantGeneration();
  const alive = () => assistantGeneration() === generation;
  const patch = (change: Partial<Outgoing>) => useAssistantStore.getState().patchOutgoing(turn.clientKey, change);
  useAssistantStore.getState().setOutgoing(turn);

  const end = await runTurn(
    {
      post: async ({ text, clientKey, chatId, page }) => {
        const body = { message: text, clientKey, ...(chatId ? { chatId } : {}), ...(page ? { page } : {}) };
        return unwrapData<ChatTurnReply>((await api.post('/assistant/chats/messages', body, { timeout: SEND_TIMEOUT_MS })).data);
      },
      getChat: fetchChat,
      listChats: async () => (await fetchChats()).chats,
      sleep,
      now: Date.now,
      online: isOnline,
      alive,
      inFront: whenChatInFront,
      isStopped: () => useAssistantStore.getState().stopping?.clientKey === turn.clientKey,
      onPhase: (phase, retryAt) => patch({ phase, retryAt }),
    },
    turn,
  );
  if (end.kind === 'dropped' || !alive()) return;
  void qc.invalidateQueries({ queryKey: assistantKeys.usage(companyId) });
  // One that was found can still be pending: the chat looks at it, and hears of a stop there.
  if (end.kind !== 'found') useAssistantStore.getState().endStop(turn.clientKey, end.kind === 'answered' && isLeftBare(end.reply));

  if (end.kind === 'failed') {
    if (end.chatGone) {
      // Deleted elsewhere: the question stays, ready to start a new chat with it.
      if (useAssistantStore.getState().activeId === turn.chatId) useAssistantStore.getState().openChat(null);
      patch({ phase: 'failed', error: end.message, retryAt: undefined, chatId: null, turnId: undefined, knownIds: [] });
      void qc.invalidateQueries({ queryKey: assistantKeys.chats(companyId) });
      return;
    }
    patch({ phase: 'failed', error: end.message, retryAt: undefined });
    if (turn.chatId) void qc.invalidateQueries({ queryKey: assistantKeys.chat(companyId, turn.chatId) });
    return;
  }

  const chatId = end.kind === 'answered' ? end.reply.chat.id : end.detail.chat.id;
  const turnId = end.kind === 'answered' ? end.reply.turnId : end.message.turnId;
  const key = assistantKeys.chat(companyId, chatId);
  // A fetch started before this reply would bring the chat back without it.
  await qc.cancelQueries({ queryKey: key });
  if (!alive()) return;
  qc.setQueryData<ChatDetail>(key, (old) =>
    end.kind === 'answered' ? mergeTurn(old, end.reply.chat, [end.reply.userMessage, end.reply.message], end.reply.draft) : end.detail,
  );
  if (end.kind === 'answered' && end.reply.usage) qc.setQueryData(assistantKeys.usage(companyId), end.reply.usage);

  const store = useAssistantStore.getState();
  store.answered();
  if (turnId) store.rememberKey(turnId, turn.clientKey, turn.page);
  // A new chat becomes the open one, unless the person has opened another meanwhile.
  if (store.activeId === turn.chatId) store.openChat(chatId);
  if (useAssistantStore.getState().outgoing?.clientKey === turn.clientKey) store.setOutgoing(null);
  void qc.invalidateQueries({ queryKey: assistantKeys.chats(companyId) });
}

export type Question = {
  text: string;
  /** The page it is asked on (`questionPage` in lib/ask-ai). */
  page?: string;
  /** Try again on a saved turn: the same key, so it is not charged twice. */
  retry?: { turnId: string; clientKey: string };
};

export function useSendQuestion() {
  const qc = useQueryClient();

  /** A turn in the open chat, or null while another is on its way or the chat cannot be written to. */
  const newTurn = useCallback(
    (text: string, retry?: Question['retry']): Outgoing | null => {
      const { outgoing, activeId } = useAssistantStore.getState();
      if (outgoing && outgoing.phase !== 'failed') return null;
      const companyId = currentCompanyId();
      const detail = activeId ? qc.getQueryData<ChatDetail>(assistantKeys.chat(companyId, activeId)) : undefined;
      if (detail?.chat.readOnly) return null;
      const list = qc.getQueryData<ChatPage>(assistantKeys.chats(companyId));
      return {
        clientKey: retry?.clientKey ?? Crypto.randomUUID(),
        chatId: activeId,
        text,
        startedAt: Date.now(),
        knownIds: detail?.messages.map((m) => m.id) ?? [],
        knownChatIds: list?.chats.map((c) => c.id) ?? [],
        ...(retry ? { turnId: retry.turnId } : {}),
        phase: 'sending',
      };
    },
    [qc],
  );

  /** Asks in the open chat. One question at a time. */
  const send = useCallback(
    ({ text, page, retry }: Question) => {
      const turn = newTurn(text, retry);
      if (turn) void follow(qc, { ...turn, ...(page ? { page } : {}) });
    },
    [qc, newTurn],
  );
  /** Try again on a question that did not get through: the same key. */
  const resend = useCallback(() => {
    const { outgoing } = useAssistantStore.getState();
    if (outgoing?.phase !== 'failed') return;
    void follow(qc, { ...outgoing, phase: 'sending', error: undefined, retryAt: undefined, startedAt: Date.now() });
  }, [qc]);
  return { send, resend };
}

/** Asks the server to stop a question, by its key. */
async function askToStop(clientKey: string): Promise<boolean> {
  const { data } = await api.post('/assistant/chats/turns/stop', { clientKey });
  return unwrapData<{ state?: string }>(data).state === 'stopping';
}

/** Stops a typed question that is being answered (`stop-question`). What became of it the chat shows, and `endStop` of the store puts its words back into the box. */
export function useStopQuestion() {
  const qc = useQueryClient();
  return useCallback(
    async ({ clientKey, text }: { clientKey: string; text: string }) => {
      const { stop, endStop, activeId } = useAssistantStore.getState();
      const isAsked = () => useAssistantStore.getState().stopping?.clientKey === clientKey;
      if (isAsked()) return;
      if (!isOnline()) return showToast(CHAT_WORDS.notStopped, 'info', 4000);
      stop(clientKey, text);
      try {
        let isStopping = await askToStop(clientKey);
        if (!isStopping) {
          // It is over, or the server had not begun yet.
          await sleep(POLL_MS);
          isStopping = isAsked() && (await askToStop(clientKey));
        }
        // One that waits its turn is not running: it is not asked again (`runTurn`).
        const { outgoing } = useAssistantStore.getState();
        const waitsItsTurn = outgoing?.clientKey === clientKey && outgoing.phase === 'queued';
        if (!isStopping && !waitsItsTurn) endStop(clientKey, false);
      } catch {
        if (isAsked()) showToast(CHAT_WORDS.notStopped, 'info', 4000);
        endStop(clientKey, false);
      }
      if (activeId) void qc.invalidateQueries({ queryKey: assistantKeys.chat(currentCompanyId(), activeId) });
    },
    [qc],
  );
}

/** How far the answer to a question, or the reading of a paper, has got. */
export function useTurnStage(clientKey: string | null) {
  return useQuery({
    queryKey: ['assistant', 'photo-stage', clientKey],
    enabled: !!clientKey,
    subscribed: useInFront(),
    refetchInterval: 2_500,
    retry: false,
    gcTime: 0,
    queryFn: async () => (await fetchProgress(clientKey ?? '')).stage ?? null,
  });
}

/** The address of one page the assistant read, by the reading's number. */
export const readingPhotoPath = (reading: number, index: number) => `/assistant/chats/readings/${reading}/photos/${index}`;

/** One page of a paper that was read, as a picture to show. Held in memory only. */
export function useReadingPhoto(reading: number, index: number) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: ['assistant', 'photo', companyId, reading, index],
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const res = await api.get<Blob>(readingPhotoPath(reading, index), { responseType: 'blob' });
      const blob = res.data;
      // A downloaded blob on the phone may not know its own type, so the answer's header is read.
      const type = String(res.headers['content-type'] ?? blob.type ?? '').split(';')[0].trim().toLowerCase();
      if (type === 'application/pdf') return { uri: null };
      const read = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('The photo could not be opened.'));
        reader.readAsDataURL(blob);
      });
      return { uri: type.startsWith('image/') ? read.replace(/^data:[^;,]*/, `data:${type}`) : read };
    },
  });
}

/** A draft can make or change anything: every screen but the chat is read again, and so is what the phone keeps for work with no signal. */
function readAllAgain(qc: QueryClient): void {
  void qc.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'assistant' });
  for (const part of COPY_PARTS) void workCopy.markOld(part);
}

export type DecisionInput = { chatId: string; draftId: string; how: 'approve' | 'cancel' | 'retry' };
export type DecisionResult = { kind: 'replied'; decision: AssistantDecision } | { kind: 'lost'; lost: LostDecision };

/**
 * Approve, cancel or carry on a draft. Where the server asks for "Confirm it's you" it answers STEP_UP_REQUIRED and the
 * API client asks for the fingerprint and retries once, as on the payment screen. If the reply is lost, the server is
 * asked what happened before anything is said.
 */
export function useDecideDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ chatId, draftId, how }: DecisionInput): Promise<DecisionResult> => {
      const generation = assistantGeneration();
      const key = assistantKeys.chat(currentCompanyId(), chatId);
      const detail = qc.getQueryData<ChatDetail>(key);
      const knownIds = detail?.messages.map((m) => m.id) ?? [];
      // An answer typed for a line that was left out since is not sent.
      const list = detail?.draft?.id === draftId ? detail.draft.list : undefined;
      const held = useAssistantStore.getState().fields[draftId] ?? [];
      const body = how === 'approve' ? fieldValuesBody(list ? stillAsked(held, list) : held) : undefined;
      const call = async () =>
        unwrapData<AssistantDecision>((await api.post(`/assistant/drafts/${draftId}/${how}`, body, { timeout: SEND_TIMEOUT_MS })).data);
      try {
        return { kind: 'replied', decision: await call() };
      } catch (err) {
        if (classifySendError(err).kind !== 'lost') throw err;
        const lost = await checkDecision({ getChat: () => fetchChat(chatId), sleep, alive: () => assistantGeneration() === generation }, draftId, knownIds);
        // A stopped list would run again, so a retry is never repeated here.
        if (how === 'retry') return { kind: 'lost', lost: lost === 'decided' ? 'decided' : 'unknown' };
        // No longer waiting, with no line in the chat to say why: sent once more, which the server answers with what
        // became of the draft without doing anything again.
        if (lost === 'running' && assistantGeneration() === generation) {
          try {
            return { kind: 'replied', decision: await call() };
          } catch {
            return { kind: 'lost', lost: 'unknown' };
          }
        }
        return { kind: 'lost', lost };
      }
    },
    onMutate: ({ draftId }) => {
      useAssistantStore.getState().setNote(draftId, null);
      return { generation: assistantGeneration() };
    },
    onSuccess: (result, { chatId, draftId, how }, { generation }) => {
      // An answer that comes after a change of company says nothing about what is kept for the new one.
      const isStill = generation === assistantGeneration();
      const store = useAssistantStore.getState();
      if (result.kind === 'lost') {
        const note =
          how === 'retry' ? (result.lost === 'decided' ? null : CARD_WORDS.retryNotKnown) : result.lost === 'waiting' ? CARD_WORDS.notConfirmed : result.lost === 'decided' ? null : CARD_WORDS.notKnown;
        store.setNote(draftId, note);
        // It may have gone through: the screens that list what a draft makes are fetched afresh.
        if (isStill) readAllAgain(qc);
        return;
      }
      const { decision } = result;
      const waiting = decision.status === 'WAITING_APPROVAL';
      if (decision.missingFields?.length) {
        const missing = decision.missingFields;
        store.setFields(draftId, (held) => mergeMissing(held, missing));
      }
      // A refused approval leaves the draft waiting: its card stays and says why. So does a failure with no line in the
      // chat to tell of it.
      const untold = decision.status === 'FAILED' && !decision.message;
      // A draft still being saved says so on its card for as long as it is.
      store.setNote(draftId, waiting || untold ? decision.reply : null);

      const key = assistantKeys.chat(currentCompanyId(), chatId);
      const over = isDraftOver(decision);
      qc.setQueryData<ChatDetail>(key, (old) => {
        if (!old) return old;
        // With no line in the chat (a WhatsApp chat), the answer itself is shown.
        const said = decision.message ? mergeTurn(old, old.chat, [decision.message]) : old;
        return over ? { ...said, draft: null, waitingDraft: said.waitingDraft?.id === draftId ? null : said.waitingDraft } : said;
      });
      if ((over && !decision.message) || untold) store.setFinished(chatId, { reply: decision.reply, record: decision.record ?? null });
      // What the draft made is fetched afresh by the screens that list it.
      if (decision.status === 'COMPLETED' && isStill) readAllAgain(qc);
    },
    // The server's state decides what stays on screen, here and in every other chat's "Draft waiting".
    onSettled: () => {
      const companyId = currentCompanyId();
      void qc.invalidateQueries({ queryKey: ['assistant', 'chat', companyId] });
      void qc.invalidateQueries({ queryKey: assistantKeys.chats(companyId) });
      // A paper can have waited for this draft.
      void sendPapers().catch(() => undefined);
    },
  });
}

/**
 * Changes to the lines of a list draft, one at a time, each on the version the one before it returned. When a change is
 * refused the draft is fetched again and what was queued behind it is dropped.
 */
export function useEditList(chatId: string, draftId: string) {
  const qc = useQueryClient();
  const queue = useRef<Promise<void>>(Promise.resolve());
  const round = useRef(0);
  const [pending, setPending] = useState(0);

  const edit = useCallback(
    (edits: ListEdit[]) => {
      const startedIn = round.current;
      setPending((n) => n + 1);
      queue.current = queue.current
        .then(async () => {
          if (round.current !== startedIn) return;
          const key = assistantKeys.chat(currentCompanyId(), chatId);
          const draft = qc.getQueryData<ChatDetail>(key)?.draft;
          if (draft?.id !== draftId || !draft.list) return;
          try {
            const res = await api.patch(`/assistant/drafts/${draftId}/list`, { version: draft.list.version, edits });
            const next = unwrapData<{ draft: AssistantDraft }>(res.data).draft;
            await qc.cancelQueries({ queryKey: key });
            qc.setQueryData<ChatDetail>(key, (old) => (old ? { ...old, draft: next } : old));
            // The list changed, so what was refused before may no longer hold.
            useAssistantStore.getState().setNote(draftId, null);
            const before = draft.list;
            const after = next.list;
            if (before && after) useAssistantStore.getState().setFields(draftId, (held) => afterListEdit(held, before, after));
          } catch (err) {
            round.current += 1;
            const status = (err as { response?: { status?: number } } | null)?.response?.status;
            showToast(status === 409 ? REVIEW_WORDS.changedElsewhere : getApiErrorMessage(err, REVIEW_WORDS.editFailed), 'error', 4000);
            await qc.invalidateQueries({ queryKey: key });
          }
        })
        .catch(() => undefined)
        .finally(() => setPending((n) => n - 1));
    },
    [qc, chatId, draftId],
  );
  return { edit, saving: pending > 0 };
}

/** Yes or No on an answer, or a report with its reason; null takes it back. */
export function useRateReply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ messageId, value, reason }: { chatId: string; messageId: string; value: ReplyFeedback['value'] | null; reason?: ReportReason }) => {
      const res = await api.put(`/assistant/messages/${messageId}/feedback`, { value, ...(reason ? { reason } : {}) });
      return unwrapData<{ feedback: ReplyFeedback | null }>(res.data).feedback;
    },
    onSuccess: (feedback, { chatId, messageId }) => {
      qc.setQueryData<ChatDetail>(assistantKeys.chat(currentCompanyId(), chatId), (old) =>
        old ? { ...old, messages: old.messages.map((m) => (m.id === messageId ? { ...m, feedback } : m)) } : old,
      );
    },
  });
}
