import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { isOnline } from '@/lib/network';
import {
  type AssistantDecision,
  type AssistantUsage,
  type ChatDetail,
  type ChatPage,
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

/**
 * Ask AI on the phone uses the same saved chats as the website. Chat text stays in memory: none of these query keys is
 * among those the app saves to disk.
 */
export const assistantKeys = {
  status: (companyId: string | null) => ['assistant', 'status', companyId] as const,
  usage: (companyId: string | null) => ['assistant', 'usage', companyId] as const,
  chats: (companyId: string | null) => ['assistant', 'chats', companyId] as const,
  chat: (companyId: string | null, chatId: string | null) => ['assistant', 'chat', companyId, chatId] as const,
};

const useCompanyId = () => useAuthStore((s) => s.user?.companyId ?? null);
const currentCompanyId = () => useAuthStore.getState().user?.companyId ?? null;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const fetchChat = async (chatId: string) => unwrapData<ChatDetail>((await api.get(`/assistant/chats/${chatId}`)).data);
const fetchChats = async () => unwrapData<ChatPage>((await api.get('/assistant/chats', { params: { source: 'app' } })).data);

/** Whether Ask AI answers, and whether it is switched off for this workspace. Asked again every 5 minutes. */
export function useAssistantStatus() {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: assistantKeys.status(companyId),
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: false,
    queryFn: async () => unwrapData<{ available: boolean; switchedOff?: boolean }>((await api.get('/assistant/status')).data),
  });
}

export function useAssistantUsage(enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: assistantKeys.usage(companyId),
    enabled,
    staleTime: 30_000,
    retry: false,
    queryFn: async () => unwrapData<AssistantUsage>((await api.get('/assistant/usage')).data),
  });
}

/** The latest saved chats made in the app or on the website. */
export function useAssistantChats(enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({ queryKey: assistantKeys.chats(companyId), enabled, staleTime: 30_000, queryFn: fetchChats });
}

/** One saved chat; looked at again every few seconds while a question in it is still being answered. */
export function useAssistantChat(chatId: string | null, enabled: boolean) {
  const companyId = useCompanyId();
  return useQuery({
    queryKey: assistantKeys.chat(companyId, chatId),
    enabled: enabled && !!chatId,
    staleTime: 0,
    // A chat deleted elsewhere is not asked for again.
    retry: (count, err: unknown) => (err as { response?: { status?: number } } | null)?.response?.status !== 404 && count < 2,
    queryFn: () => fetchChat(chatId!),
    refetchInterval: (query) => (hasLivePending(query.state.data?.messages, Date.now()) ? POLL_MS : false),
  });
}

/** Sends the question and follows it to a saved answer. Runs on if the screen is closed. */
async function follow(qc: QueryClient, turn: Outgoing): Promise<void> {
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
      onPhase: (phase, retryAt) => patch({ phase, retryAt }),
    },
    turn,
  );
  if (end.kind === 'dropped' || !alive()) return;
  void qc.invalidateQueries({ queryKey: assistantKeys.usage(companyId) });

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
  if (turnId) store.rememberKey(turnId, turn.clientKey);
  // A new chat becomes the open one, unless the person has opened another meanwhile.
  if (store.activeId === turn.chatId) store.openChat(chatId);
  if (useAssistantStore.getState().outgoing?.clientKey === turn.clientKey) store.setOutgoing(null);
  void qc.invalidateQueries({ queryKey: assistantKeys.chats(companyId) });
}

export type Question = {
  text: string;
  page?: string;
  /** Try again on a saved turn: the same key, so it is not charged twice. */
  retry?: { turnId: string; clientKey: string };
};

export function useSendQuestion() {
  const qc = useQueryClient();
  /** Asks in the open chat. One question at a time. */
  const send = useCallback(
    ({ text, page, retry }: Question) => {
      const { outgoing, activeId } = useAssistantStore.getState();
      if (outgoing && outgoing.phase !== 'failed') return;
      const companyId = currentCompanyId();
      const detail = activeId ? qc.getQueryData<ChatDetail>(assistantKeys.chat(companyId, activeId)) : undefined;
      const list = qc.getQueryData<ChatPage>(assistantKeys.chats(companyId));
      void follow(qc, {
        clientKey: retry?.clientKey ?? Crypto.randomUUID(),
        chatId: activeId,
        text,
        ...(page ? { page } : {}),
        startedAt: Date.now(),
        knownIds: detail?.messages.map((m) => m.id) ?? [],
        knownChatIds: list?.chats.map((c) => c.id) ?? [],
        ...(retry ? { turnId: retry.turnId } : {}),
        phase: 'sending',
      });
    },
    [qc],
  );
  /** Try again on a question that did not get through: the same key. */
  const resend = useCallback(() => {
    const { outgoing } = useAssistantStore.getState();
    if (outgoing?.phase !== 'failed') return;
    void follow(qc, { ...outgoing, phase: 'sending', error: undefined, retryAt: undefined, startedAt: Date.now() });
  }, [qc]);
  return { send, resend };
}

export type DecisionInput = { chatId: string; draftId: string; how: 'approve' | 'cancel' };
export type DecisionResult = { kind: 'replied'; decision: AssistantDecision } | { kind: 'lost'; lost: LostDecision };

/**
 * Approve or cancel a draft. A draft that moves money needs "Confirm it's you": the server answers STEP_UP_REQUIRED
 * and the API client asks for the fingerprint and retries once, as on the payment screen. If the reply is lost, the
 * chat is asked what happened before anything is said.
 */
export function useDecideDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ chatId, draftId, how }: DecisionInput): Promise<DecisionResult> => {
      const generation = assistantGeneration();
      const key = assistantKeys.chat(currentCompanyId(), chatId);
      const knownIds = qc.getQueryData<ChatDetail>(key)?.messages.map((m) => m.id) ?? [];
      try {
        const res = await api.post(`/assistant/drafts/${draftId}/${how}`, undefined, { timeout: SEND_TIMEOUT_MS });
        return { kind: 'replied', decision: unwrapData<AssistantDecision>(res.data) };
      } catch (err) {
        if (classifySendError(err).kind !== 'lost') throw err;
        const lost = await checkDecision({ getChat: () => fetchChat(chatId), sleep, alive: () => assistantGeneration() === generation }, draftId, knownIds);
        return { kind: 'lost', lost };
      }
    },
    onSuccess: (result, { chatId }) => {
      if (result.kind !== 'replied' || !result.decision.message) return;
      const { decision } = result;
      qc.setQueryData<ChatDetail>(assistantKeys.chat(currentCompanyId(), chatId), (old) =>
        // A refused approval leaves the draft waiting: its card stays.
        old ? mergeTurn(old, old.chat, [decision.message], decision.status === 'WAITING_APPROVAL' ? undefined : null) : old,
      );
    },
    // The server's state decides what stays on screen.
    onSettled: (_result, _err, { chatId }) => void qc.invalidateQueries({ queryKey: assistantKeys.chat(currentCompanyId(), chatId) }),
  });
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
