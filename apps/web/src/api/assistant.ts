import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** A chat turn. Replies keep the signature the API gave them: unsigned replies are not trusted as history. */
export type AssistantTurn = { role: 'user' | 'assistant'; text: string; sig?: string };
export type AssistantReply = {
  status: 'ok' | 'blocked' | 'not_configured' | 'quota_reached' | 'failure';
  reply: string;
  sig?: string;
};

/** Most earlier turns sent with a question (the API's IN_APP_HISTORY_LIMIT). */
export const ASSISTANT_HISTORY_LIMIT = 12;

export const assistantApi = {
  status: async (): Promise<{ available: boolean }> => apiData<{ available: boolean }>(await api.get('/assistant/status')),
  ask: async (message: string, history: AssistantTurn[]): Promise<AssistantReply> =>
    apiData<AssistantReply>(await api.post('/assistant/chat', { message, history: history.slice(-ASSISTANT_HISTORY_LIMIT) })),
};
