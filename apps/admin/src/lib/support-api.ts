import { api, unwrap } from './api';

export type SupportStatus = 'BOT' | 'WAITING_HUMAN' | 'HUMAN' | 'PENDING_CUSTOMER' | 'RESOLVED' | 'CLOSED';
export type SupportPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
export type SupportSender = 'USER' | 'BOT' | 'AGENT' | 'SYSTEM';
export const SUPPORT_QUEUES = ['attention', 'bot', 'unassigned', 'mine', 'pending', 'resolved'] as const;
export type SupportQueue = (typeof SUPPORT_QUEUES)[number];
export const SUPPORT_CATEGORIES = ['billing', 'bug', 'account', 'how-to', 'other'] as const;
export const SUPPORT_MESSAGE_MAX = 4000;

export const QUEUE_LABEL: Record<SupportQueue, string> = {
  attention: 'Needs attention',
  bot: 'Bot handling',
  unassigned: 'Unassigned',
  mine: 'Mine',
  pending: 'Pending customer',
  resolved: 'Resolved',
};

type Person = { id: string; name: string | null };
export type SupportListItem = {
  id: string;
  status: SupportStatus;
  priority: SupportPriority;
  category: string | null;
  tags: string[];
  subject: string | null;
  lastMessageAt: string;
  waitingSince: string | null;
  firstResponseDueAt: string | null;
  firstHumanResponseAt: string | null;
  createdAt: string;
  version: number;
  overdue: boolean;
  company: { id: string; companyName: string; companyCode: string | null; subscriptionPlan: string | null };
  user: Person;
  assignee: Person | null;
};
export type SupportCounts = { queues: Record<SupportQueue, number>; overdue: number; sweepLastRunAt: string | null };
export type SupportMessage = { id: string; sender: SupportSender; body: string; createdAt: string; authorId: string | null; authorName?: string | null; clientKey: string | null; citations: string[] };
export type SupportNote = { id: string; body: string; createdAt: string; authorId: string; authorName: string | null };
export type SupportEvent = { id: string; type: string; createdAt: string; actorId: string | null; actorName: string | null; data: Record<string, unknown> | null };
export type SupportDetail = {
  conversation: SupportListItem & {
    assigneeId: string | null;
    resolvedAt: string | null;
    rating: number | null;
    ratingComment: string | null;
    resolutionCategory: string | null;
    everHuman: boolean;
    heldByYou: boolean;
    company: SupportListItem['company'] & { subscriptionStatus: string | null; trialEndsAt: string | null; isActive: boolean };
  };
  customer: Person & { email: string; role: string | null; previousConversations: number };
  messages: SupportMessage[];
  notes: SupportNote[];
  events: SupportEvent[];
};
export type CannedReply = { id: string; title: string; body: string };
export type SupportListParams = { queue: SupportQueue; q?: string; priority?: SupportPriority; category?: string; cursor?: string; limit?: number };

const base = '/platform/support';
const conv = (id: string) => `${base}/conversations/${encodeURIComponent(id)}`;

/** The platform support inbox. Every change is recorded on the conversation's timeline and the platform audit trail. */
export const supportApi = {
  async list(params: SupportListParams): Promise<{ items: SupportListItem[]; nextCursor: string | null }> {
    const res = await api.get(`${base}/conversations`, { params: { ...params, q: params.q || undefined } });
    return unwrap(res.data);
  },
  async counts(): Promise<SupportCounts> {
    return unwrap((await api.get(`${base}/counts`)).data);
  },
  async detail(id: string): Promise<SupportDetail> {
    return unwrap((await api.get(conv(id))).data);
  },
  async takeOver(id: string): Promise<void> {
    await api.post(`${conv(id)}/take-over`);
  },
  async handBack(id: string): Promise<void> {
    await api.post(`${conv(id)}/hand-back`);
  },
  async reply(id: string, body: string, clientKey: string): Promise<void> {
    await api.post(`${conv(id)}/reply`, { body, clientKey });
  },
  async note(id: string, body: string): Promise<void> {
    await api.post(`${conv(id)}/notes`, { body });
  },
  async update(id: string, body: { priority?: SupportPriority; category?: string | null; tags?: string[] }): Promise<void> {
    await api.patch(conv(id), body);
  },
  async assign(id: string, assigneeId: string | null, reason?: string): Promise<void> {
    await api.post(`${conv(id)}/assign`, { assigneeId, reason: reason || undefined });
  },
  async resolve(id: string, resolutionCategory?: string): Promise<void> {
    await api.post(`${conv(id)}/resolve`, { resolutionCategory: resolutionCategory || undefined });
  },
  async reopen(id: string): Promise<void> {
    await api.post(`${conv(id)}/reopen`);
  },
  async admins(): Promise<Person[]> {
    return unwrap((await api.get(`${base}/admins`)).data);
  },
  async cannedReplies(): Promise<CannedReply[]> {
    return unwrap((await api.get(`${base}/canned-replies`)).data);
  },
  async setCannedReplies(replies: CannedReply[]): Promise<void> {
    await api.put(`${base}/canned-replies`, { replies });
  },
};
