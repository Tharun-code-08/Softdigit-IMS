import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** An action the assistant drafted, waiting for the user's Approve or Cancel. */
export type AssistantDraft = { id: string; number: number; summary: string };
export type AssistantDraftState = 'pending' | 'approved' | 'cancelled' | 'failed';

/**
 * A chat turn. Replies keep the signature the API gave them: unsigned replies are not
 * trusted as history. A user turn may list the names of the files sent with it (never
 * their contents); an assistant turn may carry the draft it made and what became of it.
 */
export type AssistantTurn = {
  role: 'user' | 'assistant';
  text: string;
  sig?: string;
  files?: string[];
  draft?: AssistantDraft & { state: AssistantDraftState };
};
export type AssistantReply = {
  status: 'ok' | 'blocked' | 'not_configured' | 'quota_reached' | 'failure';
  reply: string;
  sig?: string;
  draft?: AssistantDraft;
};
export type AssistantDecision = { status: 'ok' | 'failure'; reply: string };

/** Most earlier turns sent with a question (the API's IN_APP_HISTORY_LIMIT). */
export const ASSISTANT_HISTORY_LIMIT = 12;

/** Earlier turns as the API takes them: role, text and signature only. */
function historyForApi(history: AssistantTurn[]) {
  return history.slice(-ASSISTANT_HISTORY_LIMIT).map((turn) => {
    const text = turn.text || (turn.files?.length ? `(sent ${turn.files.join(', ')})` : '');
    return { role: turn.role, text, ...(turn.sig ? { sig: turn.sig } : {}) };
  });
}

export const assistantApi = {
  status: async (): Promise<{ available: boolean }> => apiData<{ available: boolean }>(await api.get('/assistant/status')),
  ask: async (message: string, history: AssistantTurn[]): Promise<AssistantReply> =>
    apiData<AssistantReply>(await api.post('/assistant/chat', { message, history: historyForApi(history) })),
  /** A question with files attached (Excel/CSV sheets, photos, PDFs, text files). */
  askWithFiles: async (message: string, history: AssistantTurn[], files: File[]): Promise<AssistantReply> => {
    const form = new FormData();
    form.append('message', message);
    form.append('history', JSON.stringify(historyForApi(history)));
    for (const file of files) form.append('files', file, file.name);
    return apiData<AssistantReply>(await api.post('/assistant/chat/files', form));
  },
  approve: async (draftId: string): Promise<AssistantDecision> =>
    apiData<AssistantDecision>(await api.post(`/assistant/tasks/${encodeURIComponent(draftId)}/approve`)),
  cancel: async (draftId: string): Promise<AssistantDecision> =>
    apiData<AssistantDecision>(await api.post(`/assistant/tasks/${encodeURIComponent(draftId)}/cancel`)),
};
