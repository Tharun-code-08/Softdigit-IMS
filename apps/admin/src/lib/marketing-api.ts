import type { StatusTone } from '@/components/ui/StatusBadge';
import { api, unwrap } from './api';

/** Campaigns written in the Control Center and sent to people who asked for news and offers (mail plan 3.1). */

export type Segment = 'all' | 'trial' | 'paid';
export const SEGMENTS: { id: Segment; label: string; hint: string }[] = [
  { id: 'all', label: 'Everyone who asked', hint: 'People in any live workspace who turned news and offers on.' },
  { id: 'trial', label: 'Trial workspaces', hint: 'Only people with a seat in a workspace that is still on its trial.' },
  { id: 'paid', label: 'Paid workspaces', hint: 'Only people with a seat in a workspace on a paid plan.' },
];
export const SEGMENT_LABEL: Record<Segment, string> = { all: 'Everyone who asked', trial: 'Trial workspaces', paid: 'Paid workspaces' };

export type CampaignStatus = 'DRAFT' | 'SENDING' | 'PAUSED' | 'SENT' | 'CANCELLED';
export const STATUS_TONE: Record<CampaignStatus, StatusTone> = { DRAFT: 'neutral', SENDING: 'info', PAUSED: 'warning', SENT: 'success', CANCELLED: 'neutral' };

/** What fits in the email design; the server refuses more. */
export const LIMITS = { name: 120, subject: 200, preheader: 200, heading: 120, paragraphs: 8, paragraph: 1500, buttonLabel: 40, buttonUrl: 500, closing: 200 } as const;

export type CampaignContent = {
  heading: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  closing?: string;
};

export type RecipientCounts = Record<'queued' | 'sending' | 'sent' | 'delivered' | 'bounced' | 'complained' | 'failed' | 'skipped', number> & { total: number };

export type Campaign = {
  id: string;
  name: string;
  subject: string;
  preheader: string | null;
  segment: Segment;
  status: CampaignStatus;
  content: CampaignContent;
  recipientCount: number;
  createdByEmail: string;
  sentByEmail: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};
export type CampaignRow = Campaign & { counts: RecipientCounts };
export type CampaignDetail = Campaign & { counts: RecipientCounts; opened: number; clicked: number };

export type CampaignDraft = { name: string; subject: string; preheader?: string; segment: Segment; content: CampaignContent };

export type Readiness = { sendingEnabled: boolean; setupProblems: string[]; canTest: boolean; canSend: boolean };
export type AutomatedEmail = { key: string; title: string; audience: string; when: string; kind: 'Product tip' | 'Billing or account' };
export type Reasoned = { reason: string; requestId: string };

const base = '/platform/marketing';
const campaign = (id: string) => `${base}/campaigns/${encodeURIComponent(id)}`;

export const marketingApi = {
  settings: async () => unwrap<Readiness>((await api.get(`${base}/settings`)).data),
  audience: async (segment: Segment) => unwrap<{ segment: Segment; count: number }>((await api.get(`${base}/audience`, { params: { segment } })).data),
  automated: async () => unwrap<AutomatedEmail[]>((await api.get(`${base}/automated`)).data),
  list: async () => unwrap<CampaignRow[]>((await api.get(`${base}/campaigns`)).data),
  get: async (id: string) => unwrap<CampaignDetail>((await api.get(campaign(id))).data),
  create: async (body: CampaignDraft) => unwrap<Campaign>((await api.post(`${base}/campaigns`, body)).data),
  update: async (id: string, body: Partial<Omit<CampaignDraft, 'preheader'>> & { preheader?: string | null }) => unwrap<Campaign>((await api.patch(campaign(id), body)).data),
  preview: async (id: string) => unwrap<{ subject: string; html: string; text: string }>((await api.get(`${campaign(id)}/preview`)).data),
  test: async (id: string, to: string) => unwrap<{ to: string; messageId: string }>((await api.post(`${campaign(id)}/test`, { to })).data),
  start: async (id: string, body: Reasoned & { confirmCount: number }) => unwrap<{ id: string; recipientCount: number; replayed: boolean }>((await api.post(`${campaign(id)}/start`, body)).data),
  pause: async (id: string, body: Reasoned) => unwrap<Campaign>((await api.post(`${campaign(id)}/pause`, body)).data),
  resume: async (id: string, body: Reasoned) => unwrap<Campaign>((await api.post(`${campaign(id)}/resume`, body)).data),
  cancel: async (id: string, body: Reasoned) => unwrap<Campaign>((await api.post(`${campaign(id)}/cancel`, body)).data),
};

/** The body of the email as one text box: paragraphs are separated by a blank line. */
export const paragraphsToText = (paragraphs: string[]) => paragraphs.join('\n\n');
export const textToParagraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

export type DraftFields = { name: string; subject: string; preheader: string; segment: Segment; heading: string; body: string; buttonLabel: string; buttonUrl: string; closing: string };

export const EMPTY_FIELDS: DraftFields = { name: '', subject: '', preheader: '', segment: 'all', heading: '', body: '', buttonLabel: '', buttonUrl: '', closing: '' };

export function fieldsOf(c: Campaign): DraftFields {
  return {
    name: c.name,
    subject: c.subject,
    preheader: c.preheader ?? '',
    segment: c.segment,
    heading: c.content.heading,
    body: paragraphsToText(c.content.paragraphs),
    buttonLabel: c.content.button?.label ?? '',
    buttonUrl: c.content.button?.url ?? '',
    closing: c.content.closing ?? '',
  };
}

/** Problems the admin can fix before saving, in the order the form shows them. The server checks the same limits again. */
export function validateFields(f: DraftFields): string[] {
  const problems: string[] = [];
  const paragraphs = textToParagraphs(f.body);
  if (!f.name.trim()) problems.push('Give the campaign a name (only the team sees it).');
  if (!f.subject.trim()) problems.push('Write a subject line.');
  if (f.subject.length > LIMITS.subject) problems.push(`The subject is over ${LIMITS.subject} characters.`);
  if (/[\r\n]/.test(f.subject) || /[\r\n]/.test(f.preheader)) problems.push('The subject and preview text must each be on one line.');
  if (f.preheader.length > LIMITS.preheader) problems.push(`The preview text is over ${LIMITS.preheader} characters.`);
  if (!f.heading.trim()) problems.push('Write a heading.');
  if (paragraphs.length === 0) problems.push('Write at least one paragraph.');
  if (paragraphs.length > LIMITS.paragraphs) problems.push(`Use at most ${LIMITS.paragraphs} paragraphs.`);
  if (paragraphs.some((p) => p.length > LIMITS.paragraph)) problems.push(`A paragraph is over ${LIMITS.paragraph} characters.`);
  const hasLabel = f.buttonLabel.trim().length > 0;
  const hasUrl = f.buttonUrl.trim().length > 0;
  if (hasLabel !== hasUrl) problems.push('A button needs both its label and its link, or neither.');
  if (hasUrl && !/^https:\/\/[^\s/$.?#][^\s]*$/i.test(f.buttonUrl.trim())) problems.push('The button link must start with https://');
  return problems;
}

export function draftOf(f: DraftFields): CampaignDraft {
  const button = f.buttonLabel.trim() && f.buttonUrl.trim() ? { label: f.buttonLabel.trim(), url: f.buttonUrl.trim() } : undefined;
  return {
    name: f.name.trim(),
    subject: f.subject.trim(),
    ...(f.preheader.trim() ? { preheader: f.preheader.trim() } : {}),
    segment: f.segment,
    content: { heading: f.heading.trim(), paragraphs: textToParagraphs(f.body), ...(button ? { button } : {}), ...(f.closing.trim() ? { closing: f.closing.trim() } : {}) },
  };
}

/** The share of people reached who did something, as a whole percent, or a dash when there is nobody to divide by. */
export function percent(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–';
}
