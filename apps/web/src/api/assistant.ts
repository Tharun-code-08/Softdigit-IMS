import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

export type AssistantTurn = { role: 'user' | 'assistant'; text: string };
export type AssistantReply = { status: 'ok' | 'not_configured' | 'quota_reached' | 'failure'; reply: string };

/** Most earlier turns sent with a question (the API's IN_APP_HISTORY_LIMIT). */
export const ASSISTANT_HISTORY_LIMIT = 12;

export const assistantApi = {
  status: async (): Promise<{ available: boolean }> => apiData<{ available: boolean }>(await api.get('/assistant/status')),
  ask: async (message: string, history: AssistantTurn[]): Promise<AssistantReply> =>
    apiData<AssistantReply>(await api.post('/assistant/chat', { message, history: history.slice(-ASSISTANT_HISTORY_LIMIT) })),
};
