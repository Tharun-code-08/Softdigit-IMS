import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { CareItem, CareRule, Complaint } from '@/features/crm/care/hooks';
import { SALES_RIGHTS, SHOP, answerGet, ok, page, setup, show, signIn } from '@/features/crm/test-kit';
import { PeoplePage } from './PeoplePage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

const asha = { id: 'k1', name: 'Asha', phone: '9000012345' };
const task: CareItem = { id: 'i1', kind: 'WARRANTY', state: 'TASK', about: 'Pump (SN-1)', aboutDate: '2027-01-20', note: 'No mobile number', doneAt: null, customer: asha, message: null };
const complaint: Complaint = { id: 'x1', shopId: SHOP.id, customer: asha, text: 'It broke', state: 'OPEN', rating: 1, solution: null, createdAt: '2026-12-30T06:00:00.000Z', solvedAt: null, owner: null, number: 12, kind: 'COMPLAINT', priority: 'NORMAL', dueAt: '2026-12-31T06:00:00.000Z', late: true, customerNote: null, chatId: 'p1' };
const rule: CareRule = { id: 'r1', name: 'Warranty ends', shopId: SHOP.id, kind: 'WARRANTY', category: '', days: 30, active: false, stopReason: 'WhatsApp: Payment is missing', template: { id: 't1', title: 'Reminder' } };
const base = setup();
const on = setup({ features: { ...base.document.features, care: true } });
const withDesk = setup({ features: { ...base.document.features, care: true, serviceDesk: true } });
const open = (now = on, at = '/crm/people?view=care') => {
  answerGet(api.get, { '/crm/setup': now, '/crm/complaints/x1/comments': [], '/crm/people': page([]), '/crm/care/items': [task], '/crm/complaints': [complaint], '/crm/care/people': [{ id: 'u1', name: 'Priya' }], '/crm/care/rules': [rule], '/crm/templates': [], '/crm/care/feedback': { asked: 0, answered: 0, average: null, answers: [] }, '/crm/referrals': [{ customer: { id: 'c9', name: 'Vimala Devi', phone: '9000100045' }, sent: 12, became: 1, leads: [{ id: 'l9', name: 'Anand Mahal' }] }] });
  return show(at, { '/crm/people': <PeoplePage /> });
};
beforeEach(() => {
  vi.clearAllMocks();
  signIn();
  api.post.mockResolvedValue(ok({ id: 'i1' }));
  api.patch.mockResolvedValue(ok(complaint));
});

describe('after the sale', () => {
  it('lists what is to be done, and a salesperson finishes it', async () => {
    open();
    expect(await screen.findByText(/Pump \(SN-1\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '9000012345' })).toHaveAttribute('href', 'tel:9000012345');
    // What makes the reminders is for whoever manages the shop.
    expect(screen.queryByRole('button', { name: 'Reminders' })).toBeNull();
    fireEvent.change(screen.getByLabelText('What came of it, Asha'), { target: { value: 'Extended' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/care/items/i1/done', { note: 'Extended' }));
  });

  it('solves a complaint only with what was done about it', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Complaints' }));
    expect(await screen.findByText('It broke')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'It is solved' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('What was done about it'), { target: { value: 'New one sent' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/crm/complaints/x1', { state: 'SOLVED', solution: 'New one sent' }));
  });

  it('shows nothing of the service desk while it is off', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Complaints' }));
    expect(await screen.findByText('It broke')).toBeInTheDocument();
    expect(screen.queryByText('Ticket 12')).toBeNull();
    expect(screen.queryByLabelText('Priority, Asha')).toBeNull();
  });

  it('opens the ticket of a notice, with its deadline, its chat and its priority', async () => {
    open(withDesk, '/crm/people?view=care&part=complaints&ticket=x1');
    expect(await screen.findByText('Ticket 12')).toBeInTheDocument();
    expect(screen.getByText(/Late since/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the chat' })).toHaveAttribute('href', '/crm/inbox/p1');
    fireEvent.click(screen.getByRole('button', { name: 'Mine' }));
    expect(screen.getByText('No tickets here.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Late' }));
    expect(await screen.findByText('It broke')).toBeInTheDocument();
  });

  it('says to a manager why a reminder was switched off', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Reminders' }));
    expect(await screen.findByText('WhatsApp: Payment is missing')).toBeInTheDocument();
    expect(screen.getByText(/30 days before a warranty ends/)).toBeInTheDocument();
  });

  it('names whom a customer sent, with the way to each lead', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Referrals' }));
    expect(await screen.findByText('Vimala Devi')).toBeInTheDocument();
    expect(screen.getByText('1 of 12 became a customer')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Anand Mahal' })).toHaveAttribute('href', '/crm/leads/l9');
    expect(screen.getByText('and 11 more')).toBeInTheDocument();
  });
});
