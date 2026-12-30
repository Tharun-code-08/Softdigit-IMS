import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ME, SHOP, answerGet, ok, page, refusal, setup, show, signIn } from '@/features/crm/test-kit';
import type { Chat } from '@/features/crm/types';
import { InboxPage } from './InboxPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const on = () => setup({ features: { ...setup().document.features, inbox: true } });
const chat = (more: Partial<Chat> = {}): Chat => ({
  id: 'p1', name: 'Ravi Kumar', phone: '+919841022017', channel: 'WHATSAPP', state: 'OPEN', labels: ['Furniture'], owner: { id: ME, name: 'Priya S' }, shop: SHOP,
  waitingSince: '2026-12-29T05:00:00.000Z', lastMessageAt: '2026-12-29T05:00:00.000Z', handedOver: false,
  lead: { id: 'l1', statusKey: 'contacted', statusKind: 'WORKING', need: 'Teak table', sourceKey: 'whatsapp', nextFollowUpAt: null }, isCustomer: false,
  last: { direction: 'IN', kind: 'text', body: 'Is the table there?' },
  messages: [
    { id: 'm1', direction: 'IN', kind: 'text', body: 'Is the table there?', status: 'RECEIVED', error: null, at: '2026-12-29T05:00:00.000Z', by: null, file: null },
    { id: 'm2', direction: 'OUT', kind: 'text', body: 'Yes, two', status: 'UNKNOWN', error: null, at: '2026-12-29T05:05:00.000Z', by: 'Priya S', file: null },
    { id: 'm3', direction: 'NOTE', kind: 'text', body: 'Before Pongal', status: 'READ', error: null, at: '2026-12-29T05:06:00.000Z', by: 'Priya S', file: null },
  ],
  permissions: [{ channel: 'WHATSAPP', purpose: 'ENQUIRY', state: 'YES', reason: 'Answers their enquiry', at: null }, { channel: 'WHATSAPP', purpose: 'PROMOTION', state: 'UNKNOWN', reason: 'Not asked', at: null }],
  windowEndsAt: '2026-12-30T04:55:00.000Z', blocked: null, manages: false, earlier: null, orders: [], ...more,
});

let now: Chat;
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-29T05:30:00.000Z') });
  vi.clearAllMocks();
  now = chat();
  signIn();
  answerGet(api.get, { '/crm/setup': on(), '/crm/inbox': () => page([chat()]), '/crm/inbox/summary': { mine: 1, unassigned: 0, waiting: 1, sentThisMonth: 4 }, '/crm/inbox/p1': () => now, '/crm/inbox/quick-replies': [{ id: 'q1', title: 'Shop timing', body: '10 to 8', shopId: null }] });
});
afterEach(() => vi.useRealTimers());
const open = (path = '/crm/inbox/p1') => show(path, { '/crm/inbox': <InboxPage />, '/crm/inbox/:id': <InboxPage /> });
const thread = () => screen.findByRole('list', { name: 'Messages' });

describe('the inbox', () => {
  it('lists the chats with what waits, and shows one with its lead and its messages', async () => {
    open();
    expect(await screen.findByRole('link', { name: /Ravi Kumar/ })).toHaveTextContent('Is the table there?WaitingFurniture');
    const messages = await thread();
    expect(messages).toHaveTextContent('Is the table there?');
    expect(messages).toHaveTextContent('Not known if it went');
    expect(messages).toHaveTextContent('Note, only staff see it');
    expect(screen.getByRole('region', { name: 'Lead' })).toHaveTextContent('Teak table');
    expect(await screen.findByText('1 chat waiting, 4 messages sent this month')).toBeInTheDocument();
  });

  it('stays up in a browser where scrolling answers with a promise', async () => {
    // Chrome does: an effect that hands that answer back to React crashes the page when the chat closes or changes.
    const scroll = vi.fn(() => Promise.resolve());
    Element.prototype.scrollIntoView = scroll as never;
    const view = open();
    await thread();
    expect(scroll).toHaveBeenCalled();
    expect(() => view.unmount()).not.toThrow();
  });

  it('sends once with its own key, and takes a quick reply', async () => {
    api.post.mockResolvedValue(ok({ status: 'SENT', error: null }));
    open();
    await thread();
    fireEvent.click(await screen.findByRole('button', { name: 'Shop timing' }));
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('10 to 8');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/inbox/p1/messages', { text: '10 to 8', key: expect.any(String) }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(''));
  });

  it('keeps the words when WhatsApp refuses them, and says why', async () => {
    api.post.mockRejectedValue(refusal(409, 'WINDOW_OVER', 'The 24 hours are over'));
    open();
    await thread();
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The 24 hours are over'));
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Hello');
  });

  it('offers no free message after 24 hours, and none after a stop; a note is still possible', async () => {
    now = chat({ blocked: 'WINDOW_OVER' });
    open();
    await thread();
    expect(screen.getByRole('note')).toHaveTextContent('The 24 hours are over');
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save as note' })).toBeInTheDocument();
  });

  it('sends an approved message after 24 hours, with its blanks filled', async () => {
    now = chat({ blocked: 'WINDOW_OVER' });
    answerGet(api.get, { '/crm/setup': on(), '/crm/inbox': () => page([chat()]), '/crm/inbox/summary': { mine: 1, unassigned: 0, waiting: 1, sentThisMonth: 4 }, '/crm/inbox/p1': () => now, '/crm/templates': [
      { id: 't1', title: 'Follow up', language: 'en', category: 'UTILITY', body: 'Hello {{1}}, about your {{2}}. Shall we go on?', variables: ['name', 'item'], status: 'APPROVED', rejectedReason: null },
      { id: 't2', title: 'Festival offer', language: 'en', category: 'MARKETING', body: 'Our offer is on.', variables: [], status: 'APPROVED', rejectedReason: null },
    ] });
    api.post.mockResolvedValue(ok({ status: 'SENT', error: null }));
    open();
    await thread();
    fireEvent.click(await screen.findByRole('combobox', { name: 'Approved message' }));
    // They did not agree to offers: the offer is not on the list.
    expect(screen.queryByRole('option', { name: 'Festival offer' })).toBeNull();
    fireEvent.click(await screen.findByRole('option', { name: 'Follow up' }));
    expect(screen.getByRole('textbox', { name: 'name' })).toHaveValue('Ravi');
    expect(screen.getByText('Hello Ravi, about your {{item}}. Shall we go on?')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'item' }), { target: { value: 'table' } });
    expect(screen.getByText('Hello Ravi, about your table. Shall we go on?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send this message' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/inbox/p1/template', { templateId: 't1', values: ['Ravi', 'table'], key: expect.any(String) }));
  });

  it('marks a chat from email, which has no 24 hours', async () => {
    now = chat({ channel: 'EMAIL', phone: 'kavya@example.com', windowEndsAt: null });
    open();
    await thread();
    expect(screen.getByText(/kavya@example.com · Email/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveAttribute('placeholder', 'Write your answer by email');
    expect(screen.queryByText(/write freely/)).toBeNull();
  });

  it('resolves, and hands a chat to another shop only for who manages it', async () => {
    api.post.mockResolvedValue(ok({ id: 'p1' }));
    open();
    await thread();
    expect(screen.queryByRole('region', { name: 'Hand to another shop' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/inbox/p1/state', { state: 'RESOLVED' }));
  });

  it('asks for other chats by view, state and words', async () => {
    open('/crm/inbox');
    await screen.findByRole('link', { name: /Ravi Kumar/ });
    fireEvent.click(within(screen.getByRole('group', { name: 'Whose chats' })).getByRole('button', { name: 'Mine' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'State' })).getByRole('button', { name: 'Resolved' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search chats' }), { target: { value: 'teak' } });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/crm/inbox', { params: { view: 'mine', state: 'RESOLVED', page: 1, q: 'teak' } }));
  });

  it('says that it is switched off', async () => {
    answerGet(api.get, { '/crm/setup': setup() });
    open('/crm/inbox');
    expect(await screen.findByText('The WhatsApp inbox is switched off')).toBeInTheDocument();
  });
});
