import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useCrmKey } from '../hooks';
import type { Article, Chat, ChatFilters, ChatRow, ChatState, ChatSummary, Page, QuickReply, Template } from '../types';

/** New messages show up on their own: asked for again every few seconds while the page is open. */
const AGAIN = 10_000;
const get = async <T,>(url: string, params?: object) => apiData<T>(await api.get(url, params ? { params } : undefined));
const post = async <T,>(url: string, body?: object) => apiData<T>(await api.post(url, body));

export function useChats({ view, state, q }: ChatFilters, page: number) {
  const key = useCrmKey();
  const params = { view, state, page, ...(q.trim() ? { q: q.trim() } : {}) };
  return useQuery({ queryKey: key('inbox', 'list', params), queryFn: () => get<Page<ChatRow>>('/crm/inbox', params), placeholderData: keepPreviousData, refetchInterval: AGAIN });
}

export function useChatSummary(enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('inbox', 'summary'), queryFn: () => get<ChatSummary>('/crm/inbox/summary'), refetchInterval: AGAIN, enabled });
}

export function useChat(id: string) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('inbox', 'chat', id), queryFn: () => get<Chat>(`/crm/inbox/${id}`), enabled: Boolean(id), refetchInterval: AGAIN });
}

export function useQuickReplies(enabled: boolean) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('inbox', 'quick'), queryFn: () => get<QuickReply[]>('/crm/inbox/quick-replies'), enabled, staleTime: 60_000 });
}

/** After anything that changes a chat, the lists, counts and leads are asked for again. */
function useWrite<Input, Out = unknown>(write: (input: Input) => Promise<Out>) {
  const client = useQueryClient();
  const key = useCrmKey();
  return useMutation({ mutationFn: write, onSettled: () => client.invalidateQueries({ queryKey: key() }) });
}

export const useSendText = (id: string) => useWrite((input: { text: string; key: string }) => post<{ status: string; error: string | null }>(`/crm/inbox/${id}/messages`, input));
export const useSendFile = (id: string) =>
  useWrite(async ({ file, key }: { file: File; key: string }) => {
    const form = new FormData();
    form.append('key', key);
    form.append('file', file);
    return apiData<{ status: string; error: string | null }>(await api.post(`/crm/inbox/${id}/files`, form, { timeout: 120_000 }));
  });
export const useSendTemplate = (id: string) => useWrite((input: { templateId: string; values: string[]; key: string }) => post<{ status: string; error: string | null }>(`/crm/inbox/${id}/template`, input));

export function useTemplates(enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('inbox', 'templates'), queryFn: () => get<Template[]>('/crm/templates'), enabled, staleTime: 30_000 });
}
export const useAddTemplate = () => useWrite((input: { title: string; language: string; category: string; body: string }) => post<Template>('/crm/templates', input));
export const useRemoveTemplate = () => useWrite(async (templateId: string) => apiData(await api.delete(`/crm/templates/${templateId}`)));
export const useAddNote = (id: string) => useWrite((note: string) => post(`/crm/inbox/${id}/notes`, { note }));
export const useGiveChat = (id: string) => useWrite((ownerId: string | null) => post(`/crm/inbox/${id}/owner`, { ownerId }));
export const useChatState = (id: string) => useWrite((state: ChatState) => post(`/crm/inbox/${id}/state`, { state }));
export const useChatLabels = (id: string) => useWrite(async (labels: string[]) => apiData(await api.put(`/crm/inbox/${id}/labels`, { labels })));
export const useHandOver = (id: string) => useWrite((input: { shopId: string; note?: string }) => post(`/crm/inbox/${id}/handover`, input));
export const useShareEarlier = (id: string) => useWrite((share: boolean) => post(`/crm/inbox/${id}/share`, { share }));
export const useMakeLead = (id: string) => useWrite(() => post(`/crm/inbox/${id}/lead`));
export const useChatAi = (id: string) => useWrite((on: boolean) => post(`/crm/inbox/${id}/ai`, { on }));
/** A summary, a reply to look at, or a translation. Nothing is sent, so nothing is asked for again. */
export const useAssist = (id: string) => useMutation({ mutationFn: (input: { kind: 'summary' } | { kind: 'reply' } | { kind: 'translate'; messageId: string; to: 'en' | 'ta' }) => post<{ text: string }>(`/crm/inbox/${id}/assist`, input) });
/** Help articles for staff, found by their words or a label. */
export function useArticles(q: string, label: string) {
  const key = useCrmKey();
  const params = { ...(q.trim() ? { q: q.trim() } : {}), ...(label ? { label } : {}) };
  return useQuery({ queryKey: key('articles', params), queryFn: () => get<{ items: Article[]; labels: string[] }>('/crm/articles', params), placeholderData: keepPreviousData, staleTime: 30_000 });
}
export const useSaveArticle = () => useWrite(async ({ id, ...article }: Pick<Article, 'title' | 'body' | 'labels'> & { id?: string }) => apiData<Article>(await (id ? api.put(`/crm/articles/${id}`, article) : api.post('/crm/articles', article))));
export const useRemoveArticle = () => useWrite(async (id: string) => apiData<{ id: string }>(await api.delete(`/crm/articles/${id}`)));
export const useAddQuickReply = () => useWrite((input: { title: string; body: string }) => post('/crm/inbox/quick-replies', input));
export const useRemoveQuickReply = () => useWrite(async (replyId: string) => apiData(await api.delete(`/crm/inbox/quick-replies/${replyId}`)));

export const fetchChatFile = async (chatId: string, messageId: string): Promise<Blob> => (await api.get(`/crm/inbox/${chatId}/messages/${messageId}/file`, { responseType: 'blob', timeout: 120_000 })).data;
