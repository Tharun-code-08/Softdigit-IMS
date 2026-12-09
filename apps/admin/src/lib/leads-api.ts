import type { StatusTone } from '@/components/ui/StatusBadge';
import { api, unwrap } from './api';
import type { Reasoned } from './coupons-api';

/** Sales leads from the public "Talk to us" form. */

export const LEAD_STATUSES = ['new', 'contacted', 'demo_booked', 'quoted', 'won', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export type LeadSource = 'enterprise_card' | 'demo_button' | 'contact_page' | 'pricing_page';
export type BusinessType = 'retail' | 'wholesale' | 'distribution' | 'warehouse' | 'manufacturing' | 'other';
export type PreferredCall = 'morning' | 'afternoon' | 'evening' | 'any';

export type Lead = {
  id: string;
  name: string;
  businessName: string;
  phone: string;
  email: string;
  city: string | null;
  businessType: BusinessType | null;
  shops: number | null;
  users: number | null;
  currentSoftware: string | null;
  message: string | null;
  preferredCall: PreferredCall | null;
  source: LeadSource;
  status: LeadStatus;
  ownerEmail: string | null;
  /** A calendar day: an ISO date, or an ISO date-time at midnight UTC. */
  followUpOn: string | null;
  statusChangedAt: string;
  createdAt: string;
  updatedAt: string;
};

export type LeadNote = { id: string; body: string; authorEmail: string; createdAt: string };
export type LeadDetail = Lead & { notes: LeadNote[] };

export type LeadList = { items: Lead[]; total: number; counts: Partial<Record<LeadStatus, number>> };
export type LeadFilters = { status?: LeadStatus; q?: string; owner?: string; take?: number; skip?: number };

export type LeadChange = { status?: LeadStatus; ownerEmail?: string | null; followUpOn?: string | null };

const base = '/platform/leads';

export const leadsApi = {
  list: async (filters: LeadFilters = {}) => {
    const params: Record<string, string | number> = {};
    if (filters.status) params.status = filters.status;
    if (filters.q) params.q = filters.q;
    if (filters.owner) params.owner = filters.owner;
    if (filters.take !== undefined) params.take = filters.take;
    if (filters.skip) params.skip = filters.skip;
    return unwrap<LeadList>((await api.get(base, { params })).data);
  },
  get: async (id: string) => unwrap<LeadDetail>((await api.get(`${base}/${encodeURIComponent(id)}`)).data),
  update: async (id: string, body: LeadChange & Reasoned) => unwrap<Lead & { changed: boolean }>((await api.patch(`${base}/${encodeURIComponent(id)}`, body)).data),
  addNote: async (id: string, body: string) => unwrap<LeadNote>((await api.post(`${base}/${encodeURIComponent(id)}/notes`, { body })).data),
};

export const STATUS_LABEL: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  demo_booked: 'Demo booked',
  quoted: 'Quoted',
  won: 'Won',
  lost: 'Lost',
};

export const STATUS_TONE: Record<LeadStatus, StatusTone> = {
  new: 'info',
  contacted: 'neutral',
  demo_booked: 'warning',
  quoted: 'warning',
  won: 'success',
  lost: 'danger',
};

export const SOURCE_LABEL: Record<LeadSource, string> = {
  enterprise_card: 'Enterprise card',
  demo_button: 'Demo button',
  contact_page: 'Contact page',
  pricing_page: 'Pricing page',
};

export const BUSINESS_TYPE_LABEL: Record<BusinessType, string> = {
  retail: 'Retail',
  wholesale: 'Wholesale',
  distribution: 'Distribution',
  warehouse: 'Warehouse',
  manufacturing: 'Manufacturing',
  other: 'Other',
};

export const PREFERRED_CALL_LABEL: Record<PreferredCall, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  any: 'Any time',
};

/** "YYYY-MM-DD" of a date in the admin's own time zone. */
export function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const dayOfMonth = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${dayOfMonth}`;
}

/** The calendar day of a follow-up value ("YYYY-MM-DD"), whatever time part it carries. */
export function followUpDay(value: string | null): string {
  return value ? value.slice(0, 10) : '';
}

/** A calendar day for people: "5 Dec 2026". Read as written, so no time zone moves it a day. */
export function formatCalendarDay(value: string | null): string {
  const [y, m, d] = followUpDay(value).split('-').map(Number);
  if (!y || !m || !d) return '—';
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export type FollowUpState = 'none' | 'overdue' | 'today' | 'upcoming';

/** Where a lead's follow-up stands. A lead that is won or lost needs no follow-up, so it is never due. */
export function followUpState(lead: Pick<Lead, 'followUpOn' | 'status'>, now = new Date()): FollowUpState {
  const due = followUpDay(lead.followUpOn);
  if (!due) return 'none';
  if (lead.status === 'won' || lead.status === 'lost') return 'upcoming';
  const today = localDay(now);
  if (due < today) return 'overdue';
  return due === today ? 'today' : 'upcoming';
}
