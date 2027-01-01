import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SALES_RIGHTS, SHOP, answerGet, ok, page, setup, show, signIn } from '@/features/crm/test-kit';
import type { Campaign, Preview, Result, Segment } from '@/features/crm/campaigns/types';
import { conditionInWords, leadConditionInWords } from '@/features/crm/campaigns/words';
import { PeoplePage } from './PeoplePage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

const group: Segment = { id: 'g1', name: 'Not seen lately', shopId: SHOP.id, definition: { all: [{ kind: 'bought', category: 'Chairs', days: 90, not: true }] } };
const campaign = (more: Partial<Campaign> = {}): Campaign => ({ id: 'c1', name: 'Diwali', state: 'DRAFT', stopReason: null, windowDays: 30, shop: SHOP, segment: { id: 'g1', name: group.name }, template: { id: 't1', title: 'Offer', body: 'Hello {{1}}', variables: ['name'] }, channel: 'WHATSAPP', startAt: null, email: null, people: null, cost: null, approvedAt: null, finishedAt: null, createdAt: '2026-12-31T06:00:00.000Z', mayApprove: true, ...more });
const preview = (more: Partial<Preview> = {}): Preview => ({ customers: 12, people: 5, without: { noNumber: 1, notAsked: 6, stopped: 0, sameNumber: 0 }, first: ['Asha'], cost: '2.50', aDay: 250, problem: null, ...more });
const result = (one: Campaign): Result => ({ campaign: one, people: { waiting: 3, sent: 2, skipped: 1, failed: 0, unknown: 0, delivered: 2, read: 1, answered: 1, stopped: 0 }, reasons: [{ note: 'Asked for no more messages', people: 1 }], leads: 1, deals: { count: 1, won: 0 }, sales: { count: 1, value: '4500.00', invoices: [{ id: 'i1', number: 'INV-1', date: '2026-12-31', customer: 'Asha', value: '4500.00' }] }, counted: 'How it is counted.' });
const base = setup();
const on = setup({ features: { ...base.document.features, campaigns: true } });
const open = (view: string, answers: Record<string, unknown> = {}) => {
  answerGet(api.get, { '/crm/setup': on, '/crm/people': page([]), '/crm/segments': [group], '/crm/segments/choices': { categories: ['Chairs'], groups: [], fields: [] }, '/crm/templates': [{ id: 't1', title: 'Offer', status: 'APPROVED', variables: ['name'], body: 'Hello {{1}}', language: 'en', category: 'MARKETING', rejectedReason: null }], '/crm/campaigns': [campaign()], '/crm/campaigns/c1/preview': preview(), ...answers });
  return show(`/crm/people?view=${view}`, { '/crm/people': <PeoplePage /> });
};

beforeEach(() => {
  vi.clearAllMocks();
  signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage', 'crm_config:write'] });
  api.post.mockResolvedValue(ok(campaign({ state: 'RUNNING' })));
});

describe('customer groups and campaigns', () => {
  it('are not offered while switched off, nor to salespeople', async () => {
    open('campaigns', { '/crm/setup': base });
    expect(await screen.findByText('No people yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Campaigns' })).toBeNull();
    signIn();
    open('campaigns');
    await waitFor(() => expect(screen.getAllByText('No people yet')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Campaigns' })).toBeNull();
  });

  it('says in words who belongs to a group, and counts before saving', async () => {
    open('groups');
    expect(await screen.findByText('Did not buy Chairs in the last 90 days')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change Not seen lately' }));
    api.post.mockResolvedValue(ok(preview()));
    fireEvent.change(screen.getByLabelText('Days, condition 1'), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Count them' }));
    expect(await screen.findByText('12 customers, 5 may be written to on WhatsApp')).toBeInTheDocument();
    expect(screen.getByText('6 have not agreed to offers from this shop on WhatsApp')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/crm/segments/count', { shopId: SHOP.id, definition: { all: [{ kind: 'bought', category: 'Chairs', days: 60, not: true }] } });
    expect(conditionInWords({ kind: 'spent', atLeast: 100000, days: 365 })).toBe('Bought for ₹1,00,000 or more in the last 365 days');
  });

  it('shows people and cost, and starts only after a second yes', async () => {
    open('campaigns&campaign=c1');
    expect(await screen.findByText('Hello {{name}}')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve and send' }));
    expect(api.post).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog').catch(() => screen.getByRole('dialog'));
    expect(dialog).toHaveTextContent('Send it to 5 people?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve and send' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/campaigns/c1/approve', { people: 5, cost: '2.50' }));
  });

  it('sends an email on a chosen day, to a group of open leads', async () => {
    const all = setup({ features: { ...base.document.features, campaigns: true, leadCampaigns: true, emailCampaigns: true, email: true } });
    open('campaigns', { '/crm/setup': all, '/crm/email-templates': [{ id: 'e1', name: 'Offer', subject: 'For {{name}}', body: 'Hello' }] });
    fireEvent.click(await screen.findByRole('button', { name: 'New campaign' }));
    fireEvent.change(screen.getByPlaceholderText('Diwali offer'), { target: { value: 'By mail' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Email' }));
    expect(screen.getByLabelText('Email text')).toBeInTheDocument();
    expect(screen.queryByLabelText('WhatsApp message')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'On a day and time' }));
    expect(screen.getByLabelText('Time it starts')).toHaveValue('10:00');
    expect(screen.getByRole('button', { name: 'Save the draft' })).toBeDisabled();
  });

  it('makes a group of open leads only where that is on', async () => {
    open('groups');
    fireEvent.click(await screen.findByRole('button', { name: 'New group' }));
    expect(screen.queryByRole('button', { name: 'Open leads' })).toBeNull();
  });

  it('counts a group of every open lead', async () => {
    open('groups', { '/crm/setup': setup({ features: { ...base.document.features, campaigns: true, leadCampaigns: true } }) });
    fireEvent.click(await screen.findByRole('button', { name: 'New group' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open leads' }));
    expect(screen.getByText('Every open lead of the shop belongs to it')).toBeInTheDocument();
    api.post.mockResolvedValue(ok(preview()));
    fireEvent.click(screen.getByRole('button', { name: 'Count them' }));
    expect(await screen.findByText('12 open leads, 5 may be written to on WhatsApp')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/crm/segments/count', { shopId: SHOP.id, definition: { of: 'leads', all: [] } });
    expect(leadConditionInWords({ kind: 'source', anyOf: ['walk_in'] }, base.document)).toBe('Came from Walk-in');
  });

  it('says when one that waits will start, and it can be stopped before', async () => {
    const waiting = campaign({ state: 'SCHEDULED', channel: 'EMAIL', startAt: '2027-03-04T04:30:00.000Z', template: null, email: { id: 'e1', name: 'Offer', subject: 'For {{name}}', body: 'Hello from us' }, people: 5 });
    open('campaigns&campaign=c1', { '/crm/campaigns': [waiting], '/crm/campaigns/c1/result': { ...result(waiting), toLeads: true, became: 2 } });
    expect(await screen.findByText(/^It starts 4 Mar/)).toBeInTheDocument();
    expect(screen.getByText('Hello from us')).toBeInTheDocument();
    expect(await screen.findByText('Became customers')).toBeInTheDocument();
    expect(screen.queryByText('Read, at least')).toBeNull();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
  });

  it('offers no sending when something stands in the way', async () => {
    open('campaigns&campaign=c1', { '/crm/campaigns/c1/preview': preview({ problem: 'Connect your own WhatsApp number first' }) });
    expect(await screen.findByText('Connect your own WhatsApp number first')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve and send' })).toBeNull();
  });

  it('shows what came of it and can be stopped', async () => {
    const running = campaign({ state: 'RUNNING', people: 6, cost: '3.00' });
    open('campaigns&campaign=c1', { '/crm/campaigns': [running], '/crm/campaigns/c1/result': result(running) });
    expect(await screen.findByText('1 person: Asked for no more messages')).toBeInTheDocument();
    expect(screen.getByText('How it is counted.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/campaigns/c1/stop', {}));
  });
});
