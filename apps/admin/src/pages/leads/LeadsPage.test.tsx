import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { followUpState, localDay, type Lead, type LeadDetail } from '@/lib/leads-api';
import { LeadsPage } from './LeadsPage';
import { choose } from '@/test/choose';

/** A day relative to today, as the API sends a follow-up day. */
function dayFromToday(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return localDay(d);
}

const lead = (over: Partial<Lead> = {}): Lead => ({
  id: 'l1',
  name: 'Ravi Kumar',
  businessName: 'Kumar Traders',
  phone: '+91 98765 43210',
  email: 'ravi@kumar.example',
  city: 'Coimbatore',
  businessType: 'wholesale',
  shops: 3,
  users: 12,
  currentSoftware: 'Tally',
  message: 'We want one stock view across three godowns.',
  preferredCall: 'evening',
  source: 'enterprise_card',
  status: 'new',
  ownerEmail: null,
  followUpOn: null,
  statusChangedAt: '2026-12-05T10:00:00.000Z',
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  ...over,
});

const detail = (over: Partial<LeadDetail> = {}): LeadDetail => ({
  ...lead(),
  notes: [{ id: 'n1', body: 'Called once, no answer', authorEmail: 'sales@softdigit.example', createdAt: '2026-12-06T09:00:00.000Z' }],
  ...over,
});

const overdue = lead({ id: 'l2', businessName: 'Late Stores', name: 'Anu', status: 'contacted', followUpOn: dayFromToday(-3) });
const today = lead({ id: 'l3', businessName: 'Today Mart', name: 'Bala', status: 'quoted', followUpOn: dayFromToday(0) });
const later = lead({ id: 'l4', businessName: 'Later Ltd', name: 'Chitra', status: 'demo_booked', followUpOn: dayFromToday(5), ownerEmail: 'owner@softdigit.example', source: 'pricing_page' });
const closed = lead({ id: 'l5', businessName: 'Closed Co', name: 'Dev', status: 'lost', followUpOn: dayFromToday(-9) });

const list = (items: Lead[], total = items.length) => ({
  data: { success: true, data: { items, total, counts: { new: 1, contacted: 1, demo_booked: 1, quoted: 1, won: 0, lost: 1 } } },
});

/** Answers the list and the detail calls. */
function mockGet(items: Lead[], opened: LeadDetail = detail()) {
  return vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/platform/leads') return list(items);
    return { data: { success: true, data: opened } };
  });
}

function axiosError(status: number, message: string) {
  const err = new AxiosError('failed', String(status));
  err.response = { status, data: { success: false, error: { code: 'X', message } }, statusText: '', headers: {}, config: { headers: new AxiosHeaders() } };
  return err;
}

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter>
        <LeadsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.restoreAllMocks());

describe('follow-up state', () => {
  it('tells overdue, due today and upcoming apart, and ignores finished leads', () => {
    expect(followUpState({ followUpOn: null, status: 'new' })).toBe('none');
    expect(followUpState({ followUpOn: dayFromToday(-1), status: 'new' })).toBe('overdue');
    expect(followUpState({ followUpOn: `${dayFromToday(0)}T00:00:00.000Z`, status: 'contacted' })).toBe('today');
    expect(followUpState({ followUpOn: dayFromToday(2), status: 'quoted' })).toBe('upcoming');
    expect(followUpState({ followUpOn: dayFromToday(-4), status: 'won' })).toBe('upcoming');
    expect(followUpState({ followUpOn: dayFromToday(-4), status: 'lost' })).toBe('upcoming');
  });
});

describe('Leads page', () => {
  it('lists leads with plain labels, counts per status and overdue follow-ups standing out', async () => {
    mockGet([lead(), overdue, today, later, closed]);
    renderPage();
    expect(await screen.findByRole('button', { name: 'Kumar Traders' })).toBeInTheDocument();
    const tabs = screen.getByRole('group', { name: 'Filter by status' });
    expect(within(tabs).getByRole('button', { name: /^All \(5\)$/ })).toBeInTheDocument();
    expect(within(tabs).getByRole('button', { name: /^Demo booked \(1\)$/ })).toBeInTheDocument();
    expect(within(tabs).getByRole('button', { name: /^Won \(0\)$/ })).toBeInTheDocument();

    const table = screen.getByRole('table', { name: 'Leads, newest first' });
    expect(within(table).getAllByText('Enterprise card').length).toBeGreaterThan(0);
    expect(within(table).getByText('Pricing page')).toBeInTheDocument();
    expect(within(table).getByText('owner@softdigit.example')).toBeInTheDocument();
    expect(within(table).getByText(/^Overdue · /)).toBeInTheDocument();
    expect(within(table).getByText(/^Due today · /)).toBeInTheDocument();
    // A lost lead needs no follow-up, so its old date is not shown as overdue; the one overdue badge is Late Stores.
    expect(within(table).getAllByText(/^Overdue · /)).toHaveLength(1);
    expect(within(screen.getByRole('row', { name: /Late Stores/ })).getByText(/^Overdue · /)).toBeInTheDocument();
  });

  it('asks the API for one status when a tab is chosen, and for the search text', async () => {
    const get = mockGet([lead()]);
    renderPage();
    await screen.findByRole('button', { name: 'Kumar Traders' });
    expect(get).toHaveBeenCalledWith('/platform/leads', { params: { take: 25 } });

    await userEvent.click(screen.getByRole('button', { name: /^Demo booked/ }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/platform/leads', { params: { status: 'demo_booked', take: 25 } }));
    expect(screen.getByRole('button', { name: /^Demo booked/ })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search leads' }), 'kumar');
    await waitFor(() => expect(get).toHaveBeenCalledWith('/platform/leads', { params: { status: 'demo_booked', q: 'kumar', take: 25 } }));

    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter by owner' }), 'owner@softdigit.example');
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith('/platform/leads', { params: { status: 'demo_booked', q: 'kumar', owner: 'owner@softdigit.example', take: 25 } }),
    );
  });

  it('pages through the list', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(async () => list([lead()], 40));
    renderPage();
    await screen.findByText('Showing 1–1 of 40');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/platform/leads', { params: { take: 25, skip: 25 } }));
  });

  it('shows an empty state', async () => {
    vi.spyOn(api, 'get').mockImplementation(async () => list([]));
    renderPage();
    expect(await screen.findByText('No leads yet.')).toBeInTheDocument();
  });

  it('shows the API message when the list cannot be loaded', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(axiosError(503, 'Leads are unavailable right now.'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Leads are unavailable right now.');
  });

  it('opens the whole request, with its notes', async () => {
    mockGet([lead()]);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Kumar Traders' }));
    const panel = await screen.findByRole('complementary', { name: 'Lead details' });
    expect(await within(panel).findByText('We want one stock view across three godowns.')).toBeInTheDocument();
    expect(within(panel).getByText('Tally')).toBeInTheDocument();
    expect(within(panel).getByText('Evening')).toBeInTheDocument();
    expect(within(panel).getByText('Wholesale')).toBeInTheDocument();
    expect(within(panel).getByText('Called once, no answer')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'ravi@kumar.example' })).toHaveAttribute('href', 'mailto:ravi@kumar.example');
    await userEvent.click(within(panel).getByRole('button', { name: 'Close details' }));
    expect(screen.queryByRole('complementary', { name: 'Lead details' })).not.toBeInTheDocument();
  });

  it('opens the same panel from a plain cell of the row', async () => {
    const get = mockGet([lead()]);
    renderPage();
    await screen.findByRole('button', { name: 'Kumar Traders' });
    await userEvent.click(screen.getByRole('cell', { name: 'Coimbatore' }));
    const panel = await screen.findByRole('complementary', { name: 'Lead details' });
    expect(await within(panel).findByText('We want one stock view across three godowns.')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/platform/leads/l1');
  });

  it('changes the status only after a reason, and sends the reason and one request id', async () => {
    mockGet([lead()]);
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ data: { success: true, data: { ...lead({ status: 'contacted' }), changed: true } } });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Kumar Traders' }));
    const panel = await screen.findByRole('complementary', { name: 'Lead details' });
    const save = within(panel).getByRole('button', { name: 'Save changes…' });
    expect(save).toBeDisabled();
    await choose(within(panel).getByLabelText('Status'), 'contacted');
    await userEvent.click(save);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Status: New → Contacted')).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Save changes' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByRole('textbox'), 'Spoke to the owner');
    await userEvent.click(confirm);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/platform/leads/l1', { status: 'contacted', reason: 'Spoke to the owner', requestId: expect.any(String) }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('sends the owner and follow-up day, and null to clear them', async () => {
    mockGet([later], detail({ ...later, notes: [] }));
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({ data: { success: true, data: { ...later, changed: true } } });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Later Ltd' }));
    const panel = await screen.findByRole('complementary', { name: 'Lead details' });
    const owner = await within(panel).findByLabelText('Owner (email)');
    expect(owner).toHaveValue('owner@softdigit.example');
    await userEvent.clear(owner);
    await userEvent.clear(within(panel).getByLabelText('Follow up on'));
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes…' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Handed back to the pool');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/platform/leads/l4', { ownerEmail: null, followUpOn: null, reason: 'Handed back to the pool', requestId: expect.any(String) }),
    );
  });

  it('checks the owner is an email before asking for a reason', async () => {
    mockGet([lead()]);
    const patch = vi.spyOn(api, 'patch');
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Kumar Traders' }));
    const panel = await screen.findByRole('complementary', { name: 'Lead details' });
    await userEvent.type(await within(panel).findByLabelText('Owner (email)'), 'not-an-email');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes…' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('must be an email');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(patch).not.toHaveBeenCalled();
  });

  it('shows the server error in the dialog and keeps the same request id on retry', async () => {
    mockGet([lead()]);
    const patch = vi
      .spyOn(api, 'patch')
      .mockRejectedValueOnce(axiosError(400, 'This lead was already closed.'))
      .mockResolvedValueOnce({ data: { success: true, data: { ...lead({ status: 'won' }), changed: true } } });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Kumar Traders' }));
    const panel = await screen.findByRole('complementary', { name: 'Lead details' });
    await choose(await within(panel).findByLabelText('Status'), 'won');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes…' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Signed');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This lead was already closed.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch.mock.calls[1][1]).toEqual(patch.mock.calls[0][1]);
  });

  it('adds a note', async () => {
    mockGet([lead()]);
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { id: 'n2', body: 'Demo on Friday', authorEmail: 'me@softdigit.example', createdAt: '2026-12-07T09:00:00.000Z' } } });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Kumar Traders' }));
    const panel = await screen.findByRole('complementary', { name: 'Lead details' });
    const add = await within(panel).findByRole('button', { name: 'Add note' });
    expect(add).toBeDisabled();
    await userEvent.type(within(panel).getByLabelText('New note'), '  Demo on Friday ');
    await userEvent.click(add);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/platform/leads/l1/notes', { body: 'Demo on Friday' }));
    await waitFor(() => expect(within(panel).getByLabelText('New note')).toHaveValue(''));
  });
});
