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
export type AssistantDecision = { status: AssistantDraft['status']; reply: string };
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
  draft: async (): Promise<AssistantDraft | null> => apiData<{ draft: AssistantDraft | null }>(await api.get('/assistant/draft')).draft,
  approve: async (id: string): Promise<AssistantDecision> => apiData<AssistantDecision>(await api.post(`/assistant/drafts/${id}/approve`)),
  cancel: async (id: string): Promise<AssistantDecision> => apiData<AssistantDecision>(await api.post(`/assistant/drafts/${id}/cancel`)),
  /** Send a CSV or Excel file; the key makes a retry return the same import. */
  /** A spreadsheet comes back as an import (AI-2); a photo or PDF as the AI's answer (AI-3, `kind: 'document'`). */
  attachFile: async (file: File, message: string, idempotencyKey: string): Promise<AssistantFileReply | AssistantDocumentReply> => {
    const form = new FormData();
    if (message) form.append('message', message);
    form.append('file', file);
    return apiData<AssistantFileReply | AssistantDocumentReply>(await api.post('/assistant/files', form, { headers: { 'Idempotency-Key': idempotencyKey } }));
  },
  fileProgress: async (importId: string): Promise<AssistantFileReply> => apiData<AssistantFileReply>(await api.get(`/assistant/files/${importId}`)),
};
