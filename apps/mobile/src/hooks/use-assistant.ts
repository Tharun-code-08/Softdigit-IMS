import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Platform } from 'react-native';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import {
  historyForApi,
  type AssistantDecision,
  type AssistantDocumentReply,
  type AssistantDraft,
  type AssistantFileReply,
  type AssistantReply,
  type AssistantTurn,
} from '@/lib/assistant';

export const assistantKeys = {
  status: ['assistant', 'status'] as const,
  draft: ['assistant', 'draft'] as const,
};

/** Whether Ask AI answers, and whether it reads photos and PDFs. */
export function useAssistantStatus() {
  return useQuery({
    queryKey: assistantKeys.status,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => unwrapData<{ available: boolean; readsDocuments?: boolean; switchedOff?: boolean }>((await api.get('/assistant/status')).data),
  });
}

/** The draft waiting for this person's decision, if any. */
export function useAssistantDraft() {
  return useQuery({
    queryKey: assistantKeys.draft,
    retry: false,
    queryFn: async () => unwrapData<{ draft: AssistantDraft | null }>((await api.get('/assistant/draft')).data).draft,
  });
}

export function useAskAssistant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ message, history }: { message: string; history: AssistantTurn[] }) =>
      unwrapData<AssistantReply>((await api.post('/assistant/chat', { message, history: historyForApi(history) })).data),
    onSuccess: (reply) => {
      if (reply.draft !== undefined) qc.setQueryData(assistantKeys.draft, reply.draft);
    },
  });
}

/**
 * Approve or cancel a draft. A draft that moves money needs "Confirm it's you": the server answers STEP_UP_REQUIRED
 * and the API client asks for the fingerprint and retries once, as on the payment screen.
 */
export function useDecideDraft() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, how }: { id: string; how: 'approve' | 'cancel' }) =>
      unwrapData<AssistantDecision>((await api.post(`/assistant/drafts/${id}/${how}`)).data),
    onSuccess: () => qc.setQueryData(assistantKeys.draft, null),
  });
}

/** A picked file as React Native's FormData takes it. */
export type PickedFile = { uri: string; name: string; type: string };

/**
 * Send a file. A spreadsheet goes through Data import and is asked about again while it is checked; a photo or PDF
 * comes back as the AI's answer (`kind: 'document'`). The idempotency key makes a resend return the same import.
 */
export function useAttachToAssistant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, note, key }: { file: PickedFile; note: string; key: string }): Promise<AssistantFileReply | AssistantDocumentReply> => {
      const form = new FormData();
      if (note) form.append('message', note);
      // On a phone FormData takes { uri, name, type }; in a browser it needs the bytes as a Blob.
      if (Platform.OS === 'web') form.append('file', await (await fetch(file.uri)).blob(), file.name);
      else form.append('file', file as unknown as Blob);
      let reply = unwrapData<AssistantFileReply | AssistantDocumentReply>(
        (await api.post('/assistant/files', form, { headers: { 'Content-Type': 'multipart/form-data', 'Idempotency-Key': key }, timeout: 120_000 })).data,
      );
      // The server waits a while on each call; a big sheet can take a few.
      for (let i = 0; !('kind' in reply) && reply.status === 'checking' && reply.importId && i < 20; i += 1) {
        reply = unwrapData<AssistantFileReply>((await api.get(`/assistant/files/${reply.importId}`, { timeout: 60_000 })).data);
      }
      return reply;
    },
    onSuccess: (reply) => {
      if (reply.draft !== undefined) qc.setQueryData(assistantKeys.draft, reply.draft);
    },
  });
}
