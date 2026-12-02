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
  status: 'WAITING_APPROVAL' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  createdAt: string;
};
export type AssistantDecision = { status: AssistantDraft['status']; reply: string };
export type AssistantReply = {
  status: 'ok' | 'blocked' | 'not_configured' | 'quota_reached' | 'failure';
  reply: string;
  sig?: string;
  /** The draft now waiting for a decision, if any. */
  draft?: AssistantDraft | null;
};

/** Most earlier turns sent with a question (the API's IN_APP_HISTORY_LIMIT). */
export const ASSISTANT_HISTORY_LIMIT = 12;

export const assistantApi = {
  status: async (): Promise<{ available: boolean }> => apiData<{ available: boolean }>(await api.get('/assistant/status')),
  ask: async (message: string, history: AssistantTurn[]): Promise<AssistantReply> =>
    apiData<AssistantReply>(await api.post('/assistant/chat', { message, history: history.slice(-ASSISTANT_HISTORY_LIMIT) })),
  draft: async (): Promise<AssistantDraft | null> => apiData<{ draft: AssistantDraft | null }>(await api.get('/assistant/draft')).draft,
  approve: async (id: string): Promise<AssistantDecision> => apiData<AssistantDecision>(await api.post(`/assistant/drafts/${id}/approve`)),
  cancel: async (id: string): Promise<AssistantDecision> => apiData<AssistantDecision>(await api.post(`/assistant/drafts/${id}/cancel`)),
};
