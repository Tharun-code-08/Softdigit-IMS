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
export type SupportTeam = { id: string; key: string; name: string };
export type SupportListItem = {
  id: string;
  status: SupportStatus;
  priority: SupportPriority;
  category: string | null;
  teamId: string | null;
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
  team: { id: string; key: string; name: string } | null;
};
export type SupportCounts = { queues: Record<SupportQueue, number>; overdue: number; sweepLastRunAt: string | null };
export type SupportMessage = { id: string; sender: SupportSender; body: string; createdAt: string; authorId: string | null; authorName?: string | null; clientKey: string | null; citations: string[] };
export type SupportNote = { id: string; body: string; createdAt: string; authorId: string; authorName: string | null };
export type SupportEvent = { id: string; type: string; createdAt: string; actorId: string | null; actorName: string | null; data: Record<string, unknown> | null };
/** One hand-over's context packet: the bot's summary (AI-written, unverified), what it checked, and where the chat went. */
export type EscalationPacket = {
  id: string;
  ref: string;
  team: { id: string; name: string | null } | null;
  category: string | null;
  priority: SupportPriority;
  reason: string;
  summary: string | null;
  environment: Record<string, unknown> | null;
  toolTrace: Array<{ tool: string; input: string; ok: boolean; result: string; at: string }> | null;
  articlesCited: string[];
  openQuestions: string[];
  resolvedAt: string | null;
  createdAt: string;
  /** A known problem other customers are reporting too, detected by the sweep. */
  incident: { id: string; signature: string; companies: number; ticketCount: number; platformIncidentId: string | null } | null;
};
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
  escalations: EscalationPacket[];
};
export type CannedReply = { id: string; title: string; body: string };

export type HelpStatus = 'PUBLISHED' | 'DRAFT' | 'ARCHIVED';
export type HelpArticleListItem = { id: string; slug: string; title: string; category: string | null; status: HelpStatus; revision: number; sortOrder: number; updatedAt: string; updatedBy?: { name: string | null } | null };
export type HelpArticleRevision = { id: string; revision: number; title: string; status: HelpStatus; updatedAt: string; updatedBy?: { name: string | null } | null };
export type HelpArticleDetail = HelpArticleListItem & { keywords: string[]; summary: string | null; steps: string[]; revisions: HelpArticleRevision[] };
export type HelpSaveInput = { title: string; category: string | null; keywords: string[]; summary: string | null; steps: string[]; status: HelpStatus; sortOrder?: number; slug?: string };

/** The support operation's numbers over a window (the metrics page reads this whole shape). */
export type SupportMetrics = {
  days: number;
  conversations: number;
  handovers: number;
  escalationRate: number | null;
  resolved: number;
  botResolved: number;
  botResolutionRate: number | null;
  reopens: number;
  helpfulness: { up: number; down: number };
  wrongAnswerReports: number;
  toolFailureRate: number | null;
  csat: { average: number | null; count: number };
  firstResponseMedianMinutes: number | null;
  resolutionMedianHours: number | null;
};
/** 'all' is the server's every-chat list: the top-bar search uses it, the inbox tabs do not. */
export type SupportListParams = { queue: SupportQueue | 'all'; q?: string; priority?: SupportPriority; category?: string; teamId?: string; cursor?: string; limit?: number };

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
  async release(id: string): Promise<void> {
    await api.post(`${conv(id)}/release`);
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
  async resolve(id: string, resolutionCategory?: string, botWasRight?: boolean, rootCause?: string): Promise<void> {
    await api.post(`${conv(id)}/resolve`, { resolutionCategory, botWasRight, rootCause });
  },
  async reopen(id: string): Promise<void> {
    await api.post(`${conv(id)}/reopen`);
  },
  async admins(): Promise<Person[]> {
    return unwrap((await api.get(`${base}/admins`)).data);
  },
  async teams(): Promise<SupportTeam[]> {
    return unwrap((await api.get(`${base}/teams`)).data);
  },
  async cannedReplies(): Promise<CannedReply[]> {
    return unwrap((await api.get(`${base}/canned-replies`)).data);
  },
  async setCannedReplies(replies: CannedReply[]): Promise<void> {
    await api.put(`${base}/canned-replies`, { replies });
  },
  async helpList(status?: HelpStatus): Promise<HelpArticleListItem[]> {
    return unwrap((await api.get(`${base}/help`, { params: { status } })).data);
  },
  async helpGet(id: string): Promise<HelpArticleDetail> {
    return unwrap((await api.get(`${base}/help/${encodeURIComponent(id)}`)).data);
  },
  async helpCreate(input: HelpSaveInput): Promise<HelpArticleDetail> {
    return unwrap((await api.post(`${base}/help`, input)).data);
  },
  async helpUpdate(id: string, input: HelpSaveInput): Promise<HelpArticleDetail> {
    return unwrap((await api.patch(`${base}/help/${encodeURIComponent(id)}`, input)).data);
  },
  async metrics(days?: number): Promise<SupportMetrics> {
    return unwrap((await api.get(`${base}/metrics`, { params: { days } })).data);
  },
};
