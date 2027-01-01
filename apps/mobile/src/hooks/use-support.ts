import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { unwrapData } from '@/lib/envelope';
import { BADGE_POLL_MS, type SupportConversation, type SupportMessage, type SupportUnread } from '@/lib/support-chat';

type Thread = { conversation: SupportConversation | null; messages: SupportMessage[] };
type Page = { conversation: SupportConversation; messages: SupportMessage[] };
type One = { conversation: SupportConversation };

/** The support chat endpoints the web app uses (`/support`); each acts on the signed-in person's own conversation. */
export const supportApi = {
  unread: async () => unwrapData<SupportUnread>((await api.get('/support/unread')).data),
  current: async () => unwrapData<Thread>((await api.get('/support/conversations/current')).data),
  after: async (id: string, after?: string) => unwrapData<Page>((await api.get(`/support/conversations/${id}/messages`, { params: after ? { after } : {} })).data),
  send: async (body: string, clientKey: string) => unwrapData<{ conversation: SupportConversation; message: SupportMessage }>((await api.post('/support/messages', { body, clientKey })).data),
  read: async (id: string, messageId: string) => unwrapData<{ unread: number }>((await api.post(`/support/conversations/${id}/read`, { messageId })).data),
  human: async (id: string) => unwrapData<One>((await api.post(`/support/conversations/${id}/human`)).data),
  resolve: async (id: string) => unwrapData<One>((await api.post(`/support/conversations/${id}/resolve`)).data),
  reopen: async (id: string) => unwrapData<One>((await api.post(`/support/conversations/${id}/reopen`)).data),
  rate: async (id: string, rating: number) => unwrapData<One>((await api.post(`/support/conversations/${id}/rating`, { rating })).data),
  /** 👍/👎 on one assistant reply; the same endpoint the web app uses, one rating per reply (a retry replaces it). */
  helpful: async (id: string, messageId: string, helpful: boolean, note?: string) => unwrapData<{ id: string; helpful: boolean | null }>((await api.post(`/support/conversations/${id}/feedback/${messageId}`, { helpful, note })).data),
};

export const SUPPORT_UNREAD_KEY = ['support', 'unread'] as const;

/**
 * Whether support chat is on for this workspace, and the unread replies for the More tab badge, while a page that shows
 * them is in front. Not persisted to disk (lib/persisted-keys), and holds no message text.
 */
export function useSupportUnread() {
  return useQuery({ queryKey: SUPPORT_UNREAD_KEY, queryFn: supportApi.unread, subscribed: useInFront(), refetchInterval: BADGE_POLL_MS, staleTime: 30_000, retry: false });
}
