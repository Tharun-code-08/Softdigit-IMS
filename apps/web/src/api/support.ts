import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

export type SupportStatus = 'BOT' | 'WAITING_HUMAN' | 'HUMAN' | 'PENDING_CUSTOMER' | 'RESOLVED' | 'CLOSED';
export type SupportSender = 'USER' | 'BOT' | 'AGENT' | 'SYSTEM';

export type SupportConversation = {
  id: string;
  status: SupportStatus;
  createdAt: string;
  resolvedAt: string | null;
  rating: number | null;
  canReopen: boolean;
  typicalFirstResponseMinutes: number | null;
  /** The latest open hand-over ticket (SUP-<seq>), once the chat is with the team; null before. */
  ticketRef: string | null;
  /** The team the latest ticket is routed to, by name; null before routing. */
  teamName: string | null;
  /** Replies newer than the last one this person saw, on the web or in the mobile app. */
  unread: number;
};
export type SupportMessage = { id: string; sender: SupportSender; body: string; createdAt: string; clientKey: string | null; fromTeam: boolean; /** The 👍/👎 this bot reply got, when the reader gave one. */ helpful: boolean | null };
export type SupportThread = { conversation: SupportConversation | null; messages: SupportMessage[] };

export const SUPPORT_MESSAGE_MAX = 4000;

/** The customer's support chat (`/support`). Every call acts on the signed-in person's own conversation. */
export const supportApi = {
  availability: async () => apiData<{ available: boolean }>(await api.get('/support/availability')),
  current: async () => apiData<SupportThread>(await api.get('/support/conversations/current')),
  after: async (id: string, after?: string) =>
    apiData<{ conversation: SupportConversation; messages: SupportMessage[] }>(await api.get(`/support/conversations/${id}/messages`, { params: after ? { after } : {} })),
  send: async (body: string, clientKey: string) =>
    apiData<{ conversation: SupportConversation; message: SupportMessage }>(await api.post('/support/messages', { body, clientKey })),
  read: async (id: string, messageId: string) => apiData<{ unread: number }>(await api.post(`/support/conversations/${id}/read`, { messageId })),
  human: async (id: string) => apiData<{ conversation: SupportConversation }>(await api.post(`/support/conversations/${id}/human`)),
  resolve: async (id: string) => apiData<{ conversation: SupportConversation }>(await api.post(`/support/conversations/${id}/resolve`)),
  reopen: async (id: string) => apiData<{ conversation: SupportConversation }>(await api.post(`/support/conversations/${id}/reopen`)),
  rate: async (id: string, rating: number, comment?: string) =>
    apiData<{ conversation: SupportConversation }>(await api.post(`/support/conversations/${id}/rating`, { rating, ...(comment ? { comment } : {}) })),
  helpful: async (id: string, messageId: string, helpful: boolean, note?: string) =>
    apiData<{ id: string; helpful: boolean | null }>(await api.post(`/support/conversations/${id}/feedback/${messageId}`, { helpful, note })),
};
