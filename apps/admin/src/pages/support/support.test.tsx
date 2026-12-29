import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { supportApi, type SupportDetail, type SupportListItem } from '@/lib/support-api';
import { SupportConversationPage } from './SupportConversationPage';
import { SupportInboxPage } from './SupportInboxPage';
import { SlaTimer } from './support-ui';
import { choose } from '@/test/choose';

const CONV = '7b0d2a8e-6b1d-4c3e-9a7f-1e2d3c4b5a70';
const ME = 'admin-1';
const ok = (body: unknown) => ({ data: { success: true, data: body } });

const item = (extra: Partial<SupportListItem> = {}): SupportListItem => ({
  id: CONV,
  status: 'WAITING_HUMAN',
  priority: 'HIGH',
  category: 'billing',
  teamId: null,
  tags: [],
  subject: 'I was charged twice',
  lastMessageAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  waitingSince: new Date(Date.now() - 5 * 60_000).toISOString(),
  firstResponseDueAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
  firstHumanResponseAt: null,
  createdAt: new Date().toISOString(),
  version: 2,
  overdue: false,
  company: { id: 'co-1', companyName: 'Acme Traders', companyCode: 'ACME', subscriptionPlan: 'PRO' },
  user: { id: 'u-1', name: 'Asha Rao' },
  assignee: null,
  team: null,
  ...extra,
});

const detail = (extra: Partial<SupportDetail['conversation']> = {}): SupportDetail => ({
  conversation: {
    ...item(),
    assigneeId: null,
    resolvedAt: null,
    rating: null,
    ratingComment: null,
    resolutionCategory: null,
    everHuman: false,
    heldByYou: false,
    company: { ...item().company, subscriptionStatus: 'ACTIVE', trialEndsAt: null, isActive: true },
    ...extra,
  },
  escalations: [],
  customer: { id: 'u-1', name: 'Asha Rao', email: 'asha@example.com', role: 'OWNER', previousConversations: 1 },
  messages: [
    { id: 'm1', sender: 'USER', body: 'I was charged twice this month', createdAt: new Date().toISOString(), authorId: 'u-1', clientKey: 'k1', citations: [] },
    { id: 'm2', sender: 'SYSTEM', body: 'You asked for a person.', createdAt: new Date().toISOString(), authorId: null, clientKey: null, citations: [] },  ],
  notes: [{ id: 'n1', body: 'Check the payment gateway log', createdAt: new Date().toISOString(), authorId: ME, authorName: 'Admin One' }],
  events: [{ id: 'e1', type: 'status_changed', createdAt: new Date().toISOString(), actorId: 'u-1', actorName: 'Asha Rao', data: { from: 'BOT', to: 'WAITING_HUMAN' } }],
});

function renderAt(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/support" element={<SupportInboxPage />} />
          <Route path="/support/:id" element={<SupportConversationPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

describe('Support inbox', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('lists the queue with counts and warns when the sweep has stopped', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/platform/support/counts') return ok({ queues: { attention: 3, bot: 1, unassigned: 2, mine: 0, pending: 0, resolved: 9 }, overdue: 1, sweepLastRunAt: new Date(Date.now() - 3_600_000).toISOString() });
      if (url === '/platform/support/teams') return ok([{ id: 'team-billing', key: 'billing', name: 'Billing support' }]);
      return ok({ items: [item({ overdue: true, firstResponseDueAt: new Date(Date.now() - 10 * 60_000).toISOString() })], nextCursor: null });
    });
    renderAt('/support');
    expect(await screen.findByRole('link', { name: 'I was charged twice' })).toBeTruthy();
    expect(screen.getByText(/Asha Rao · Acme Traders \(ACME\)/)).toBeTruthy();
    expect(screen.getByText(/Overdue by 10 min/)).toBeTruthy();
    expect(screen.getByText('1 overdue')).toBeTruthy();
    expect(within(screen.getByRole('button', { name: /Needs attention/ })).getByText('3')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('support sweep has not run');
    expect(get).toHaveBeenCalledWith('/platform/support/conversations', { params: { queue: 'attention', q: undefined, priority: undefined, category: undefined, teamId: undefined, cursor: undefined } });

    fireEvent.click(screen.getByRole('button', { name: /Resolved/ }));
    await waitFor(() => expect(get).toHaveBeenCalledWith('/platform/support/conversations', expect.objectContaining({ params: expect.objectContaining({ queue: 'resolved' }) })));
  });

  it('opens a chat from a plain cell of its row, keeping the queue as its subject link does', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/platform/support/counts') return ok({ queues: { attention: 0, bot: 1, unassigned: 0, mine: 0, pending: 0, resolved: 0 }, overdue: 0, sweepLastRunAt: new Date().toISOString() });
      if (url === '/platform/support/teams') return ok([]);
      return ok({ items: [item()], nextCursor: null });
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/support?queue=bot']}>
          <Routes>
            <Route path="/support" element={<SupportInboxPage />} />
            <Route path="/support/:id" element={<p>chat page</p>} />
          </Routes>
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const href = (await screen.findByRole('link', { name: 'I was charged twice' })).getAttribute('href');
    expect(href).toBe(`/support/${CONV}?queue=bot`);
    fireEvent.click(screen.getByRole('cell', { name: 'No one' }));
    expect(screen.getByText('chat page')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('shows the first-response clock only while it applies', () => {
    const { rerender } = render(<SlaTimer item={item()} />);
    expect(screen.getByText(/2 h left/)).toBeTruthy();
    rerender(<SlaTimer item={item({ firstHumanResponseAt: new Date().toISOString() })} />);
    expect(screen.getByText('Answered')).toBeTruthy();
    rerender(<SlaTimer item={item({ status: 'BOT', firstResponseDueAt: null })} />);
    expect(screen.getByText('–')).toBeTruthy();
  });
});

describe('Support conversation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useSession.setState({ user: { id: ME } as never });
  });

  const mockGet = (d: SupportDetail) =>
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url.endsWith('/messages')) return ok({ conversation: { version: d.conversation.version }, messages: [] });
      if (url.endsWith('/canned-replies')) return ok([{ id: 'c1', title: 'Refund steps', body: 'We have started your refund.' }]);
      return ok(d);
    });

  it('shows the transcript, notes as internal, the customer context, and asks to take over before replying', async () => {
    mockGet(detail());
    const post = vi.spyOn(api, 'post').mockResolvedValue(ok({}));
    renderAt(`/support/${CONV}`);
    expect(await screen.findByText('I was charged twice this month')).toBeTruthy();
    expect(screen.getByText('Check the payment gateway log')).toBeTruthy();
    expect(screen.getByText(/Only admins see these/)).toBeTruthy();
    expect(screen.getByText('asha@example.com')).toBeTruthy();
    expect(screen.queryByLabelText('Reply to the customer')).toBeNull();
    expect(screen.getByText(/Take over this chat to reply/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Take over' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/platform/support/conversations/${CONV}/take-over`));
  });

  it('replies with a canned reply once held, using one client key per reply', async () => {
    mockGet(detail({ status: 'HUMAN', heldByYou: true, assigneeId: ME, assignee: { id: ME, name: 'Admin One' } }));
    const post = vi.spyOn(api, 'post').mockRejectedValueOnce(new Error('Network Error')).mockResolvedValue(ok({}));
    renderAt(`/support/${CONV}`);
    const box = await screen.findByLabelText('Reply to the customer');
    await choose(screen.getByLabelText('Insert a canned reply'), 'c1');
    expect((box as HTMLTextAreaElement).value).toBe('We have started your refund.');
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect(await screen.findByText(/Your reply is kept/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    const keys = post.mock.calls.map((c) => (c[1] as { clientKey: string }).clientKey);
    expect(keys[0]).toBe(keys[1]);
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(''));
  });

  it('asks for a reason before reassigning a chat another admin holds', async () => {
    mockGet(detail({ status: 'HUMAN', heldByYou: false, assigneeId: 'admin-2', assignee: { id: 'admin-2', name: 'Admin Two' } }));
    const post = vi.spyOn(api, 'post').mockResolvedValue(ok({}));
    renderAt(`/support/${CONV}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Reassign to me' }));
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Reassign to me' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Admin Two is away' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/platform/support/conversations/${CONV}/assign`, { assigneeId: ME, reason: 'Admin Two is away' }));
  });
});

describe('Support side by side', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  const screenIs = (wide: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: wide, addEventListener: () => {}, removeEventListener: () => {} }));
  // The open chat also polls for new messages.
  const quietPoll = () => vi.spyOn(api, 'get').mockResolvedValue(ok({ conversation: { version: detail().conversation.version }, messages: [] }));

  it('lists the queue beside the open chat on a wide screen and marks the open one', async () => {
    screenIs(true);
    quietPoll();
    vi.spyOn(supportApi, 'detail').mockResolvedValue(detail());
    const list = vi.spyOn(supportApi, 'list').mockResolvedValue({ items: [item(), item({ id: 'other', subject: 'Printer question' })], nextCursor: null });
    renderAt(`/support/${CONV}?queue=bot`);

    const chats = await screen.findByRole('navigation', { name: 'Chats' });
    expect(await within(chats).findByRole('link', { name: /Printer question/ })).toHaveAttribute('href', '/support/other?queue=bot');
    const links = within(chats).getAllByRole('link');
    expect(list).toHaveBeenCalledWith({ queue: 'bot' });
    expect(links.find((a) => a.getAttribute('aria-current') === 'page')).toHaveAttribute('href', `/support/${CONV}?queue=bot`);
    expect(within(chats).getByRole('link', { name: 'Inbox' })).toHaveAttribute('href', '/support?queue=bot');
  });

  it('shows only the chat on a narrower screen, and asks for no list', async () => {
    screenIs(false);
    quietPoll();
    vi.spyOn(supportApi, 'detail').mockResolvedValue(detail());
    const list = vi.spyOn(supportApi, 'list');
    renderAt(`/support/${CONV}`);

    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });

  it('keeps a half-written note when the window is resized across the wide width', async () => {
    let wide = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return wide;
      },
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    }));
    quietPoll();
    vi.spyOn(supportApi, 'detail').mockResolvedValue(detail());
    vi.spyOn(supportApi, 'list').mockResolvedValue({ items: [item()], nextCursor: null });
    renderAt(`/support/${CONV}`);
    fireEvent.change(await screen.findByLabelText('New internal note'), { target: { value: 'Half written' } });

    wide = false;
    act(() => listeners.forEach((listener) => listener()));

    expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
    expect(screen.getByLabelText('New internal note')).toHaveValue('Half written');
  });
});
