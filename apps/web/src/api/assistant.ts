import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** A chat turn. Replies keep the signature the API gave them: unsigned replies are not trusted as history. */
export type AssistantTurn = { role: 'user' | 'assistant'; text: string; sig?: string };
/** A draft the assistant made: nothing happens until the user approves it (AI-1). */
export type AssistantDraft = {
  id: string;
  taskNumber: number;
  type: string;
  summary: string;
  /** Moves money: in the phone app, approving asks the user to confirm it's them (AI-4). */
  stepUp?: boolean;
  status: 'WAITING_APPROVAL' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  createdAt: string;
};
export type AssistantDecision = { status: AssistantDraft['status']; reply: string; message?: ChatMessage | null };

/** A saved chat in the history. */
export type ChatSummary = { id: string; title: string; updatedAt: string };
export type ChatPage = { chats: ChatSummary[]; nextCursor: string | null };
/** How a turn ended: only complete turns are history the model sees again. */
export type ChatOutcome = 'pending' | 'complete' | 'blocked' | 'failed' | 'stopped';
export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  kind: 'text' | 'attachment' | 'decision';
  text: string;
  outcome: ChatOutcome;
  turnId: string | null;
  createdAt: string;
  /** Your thumbs up or down, on assistant replies. */
  feedback?: ReplyFeedback | null;
};
export type FeedbackReason = 'wrong_numbers' | 'didnt_answer' | 'too_long' | 'other';
export type ReplyFeedback = { value: 'up' | 'down'; reason: FeedbackReason | null };
export type ChatDetail = { chat: { id: string; title: string }; messages: ChatMessage[]; draft: AssistantDraft | null };
/** The person's own monthly AI allowance: a share and the day it starts again (the 1st, India time). Never money. */
export type AssistantUsage = { percentUsed: number; state: 'ok' | 'near' | 'reached'; resetsAt: string };

/** One question of a saved chat, answered (or refused), as the server saved it. */
export type ChatTurnReply = {
  status: AssistantReply['status'];
  chat: { id: string; title: string };
  turnId: string;
  userMessage: ChatMessage | null;
  message: ChatMessage | null;
  draft: AssistantDraft | null;
  usage?: AssistantUsage;
};
/** Where a file attached in a saved chat was saved. */
export type ChatFileFields = Partial<Pick<ChatTurnReply, 'chat' | 'turnId' | 'userMessage'>> & { message?: ChatMessage | null };
export type AssistantReply = {
  status: 'ok' | 'blocked' | 'not_configured' | 'quota_reached' | 'failure';
  reply: string;
  sig?: string;
  /** The draft now waiting for a decision, if any. */
  draft?: AssistantDraft | null;
};

/** An attached spreadsheet (AI-2): a draft card, still being checked, or why there is nothing to approve. */
export type AssistantFileReply = {
  status: 'draft' | 'checking' | 'problem';
  reply: string;
  importId?: string;
  draft?: AssistantDraft | null;
  /** A page with the full picture: the import, or Data import. */
  link?: string;
};

/** What the AI made of an attached photo or PDF (AI-3): its answer, and the draft it prepared, if any. */
export type AssistantDocumentReply = AssistantReply & { kind: 'document' };

/** Most earlier turns sent with a question (the API's IN_APP_HISTORY_LIMIT). */
export const ASSISTANT_HISTORY_LIMIT = 12;

export const assistantApi = {
  status: async (): Promise<{ available: boolean; readsDocuments?: boolean }> =>
    apiData<{ available: boolean; readsDocuments?: boolean }>(await api.get('/assistant/status')),
  /** A signal lets the user stop waiting (Stop); the server may still finish the answer. */
  ask: async (message: string, history: AssistantTurn[], signal?: AbortSignal): Promise<AssistantReply> =>
    apiData<AssistantReply>(
      await api.post(
        '/assistant/chat',
        {
          message,
          // Only the fields the API takes.
          history: history.slice(-ASSISTANT_HISTORY_LIMIT).map(({ role, text, sig }) => ({ role, text, ...(sig ? { sig } : {}) })),
        },
        signal ? { signal } : undefined,
      ),
    ),
  /** Saved chats, newest first; `q` searches titles. */
  usage: async (): Promise<AssistantUsage> => apiData<AssistantUsage>(await api.get('/assistant/usage')),
  chats: async (params: { cursor?: string; q?: string } = {}): Promise<ChatPage> =>
    apiData<ChatPage>(await api.get('/assistant/chats', { params: { ...(params.cursor ? { cursor: params.cursor } : {}), ...(params.q ? { q: params.q } : {}) } })),
  chat: async (id: string): Promise<ChatDetail> => apiData<ChatDetail>(await api.get(`/assistant/chats/${id}`)),
  /**
   * A question in a saved chat (a new one without chatId). `clientKey` names the question: sending it again (Try
   * again) returns the saved answer instead of asking twice. The signal stops waiting; the server still saves the answer.
   */
  askInChat: async (input: { chatId: string | null; clientKey: string; message: string }, signal?: AbortSignal): Promise<ChatTurnReply> =>
    apiData<ChatTurnReply>(
      await api.post(
        '/assistant/chats/messages',
        { message: input.message, clientKey: input.clientKey, ...(input.chatId ? { chatId: input.chatId } : {}) },
        signal ? { signal } : undefined,
      ),
    ),
  /** Rates a reply; null removes the rating. A reason goes with a thumbs down only. */
  feedback: async (messageId: string, value: ReplyFeedback['value'] | null, reason?: FeedbackReason | null): Promise<ReplyFeedback | null> =>
    apiData<{ feedback: ReplyFeedback | null }>(
      await api.put(`/assistant/messages/${messageId}/feedback`, { value, ...(reason ? { reason } : {}) }),
    ).feedback,
  renameChat: async (id: string, title: string): Promise<ChatSummary> => apiData<ChatSummary>(await api.patch(`/assistant/chats/${id}`, { title })),
  deleteChat: async (id: string): Promise<void> => {
    await api.delete(`/assistant/chats/${id}`);
  },
  draft: async (): Promise<AssistantDraft | null> => apiData<{ draft: AssistantDraft | null }>(await api.get('/assistant/draft')).draft,
  approve: async (id: string): Promise<AssistantDecision> => apiData<AssistantDecision>(await api.post(`/assistant/drafts/${id}/approve`)),
  cancel: async (id: string): Promise<AssistantDecision> => apiData<AssistantDecision>(await api.post(`/assistant/drafts/${id}/cancel`)),
  /**
   * A spreadsheet comes back as an import (AI-2); a photo or PDF as the AI's answer (AI-3, `kind: 'document'`). With
   * `chat`, the file and its answer are saved in that chat (a new one when chatId is null); the key names the turn.
   */
  attachFile: async (
    file: File,
    message: string,
    idempotencyKey: string,
    chat?: { chatId: string | null },
  ): Promise<(AssistantFileReply | AssistantDocumentReply) & ChatFileFields> => {
    const form = new FormData();
    if (message) form.append('message', message);
    if (chat) {
      form.append('clientKey', idempotencyKey);
      if (chat.chatId) form.append('chatId', chat.chatId);
    }
    form.append('file', file);
    return apiData<(AssistantFileReply | AssistantDocumentReply) & ChatFileFields>(
      await api.post('/assistant/files', form, { headers: { 'Idempotency-Key': idempotencyKey } }),
    );
  },
  fileProgress: async (importId: string, chatId?: string): Promise<AssistantFileReply> =>
    apiData<AssistantFileReply>(await api.get(`/assistant/files/${importId}`, chatId ? { params: { chatId } } : undefined)),
};
