import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SupportConversation, SupportMessage } from '@/api/support';
import { useAssistantStore } from '@/lib/assistant-store';
import { useSupportStore } from '@/lib/support-store';
import { humanMinutes, SupportChat } from './SupportChat';

const mocks = vi.hoisted(() => ({
  availability: vi.fn(),
  current: vi.fn(),
  after: vi.fn(),
  send: vi.fn(),
  human: vi.fn(),
  resolve: vi.fn(),
  reopen: vi.fn(),
  rate: vi.fn(),
  read: vi.fn(),
}));
vi.mock('@/api/support', () => ({ supportApi: mocks, SUPPORT_MESSAGE_MAX: 4000 }));

const conv = (extra: Partial<SupportConversation> = {}): SupportConversation => ({
  id: 'conv-1',
  status: 'BOT',
  createdAt: new Date().toISOString(),
  resolvedAt: null,
  rating: null,
  canReopen: false,
  typicalFirstResponseMinutes: null,
  ticketRef: null,
  teamName: null,
  unread: 0,
  ...extra,
});
let seq = 0;
const message = (sender: SupportMessage['sender'], body: string, clientKey: string | null = null): SupportMessage => ({
  id: `m-${(seq += 1)}`,
  sender,
  body,
  createdAt: new Date().toISOString(),
  clientKey,
  fromTeam: sender === 'AGENT',
  helpful: null,
});

function renderChat() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SupportChat />
    </QueryClientProvider>,
  );
}

describe('SupportChat', () => {
  beforeEach(() => {
    Object.values(mocks).forEach((m) => m.mockReset());
    sessionStorage.clear();
    useSupportStore.setState({ open: true });
    useAssistantStore.setState({ open: false });
    mocks.availability.mockResolvedValue({ available: true });
    mocks.current.mockResolvedValue({ conversation: null, messages: [] });
    mocks.after.mockImplementation(async () => ({ conversation: conv(), messages: [] }));
    mocks.read.mockResolvedValue({ unread: 0 });
  });
  afterEach(() => {
    useSupportStore.setState({ open: false });
  });

  it('New chat ends the conversation and shows an empty chat until the next message', async () => {
    mocks.current.mockResolvedValue({ conversation: conv(), messages: [message('USER', 'Old question'), message('BOT', 'Old answer')] });
    mocks.resolve.mockResolvedValue({ conversation: conv({ status: 'RESOLVED' }) });
    renderChat();
    expect(await screen.findByText('Old question')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    await waitFor(() => expect(mocks.resolve).toHaveBeenCalledWith('conv-1'));
    expect(await screen.findByText(/Replies may come from an AI assistant first/)).toBeInTheDocument();
    expect(screen.queryByText('Old question')).not.toBeInTheDocument();

    mocks.send.mockImplementation(async (body: string, clientKey: string) => ({ conversation: conv({ id: 'conv-2' }), message: message('USER', body, clientKey) }));
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'A new question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalled());
    expect(await screen.findByText('A new question')).toBeInTheDocument();
    expect(screen.queryByText('Old answer')).not.toBeInTheDocument();
  });

  it('asks before a New chat ends a conversation with a person', async () => {
    mocks.current.mockResolvedValue({ conversation: conv({ status: 'HUMAN' }), messages: [message('AGENT', 'Looking into it')] });
    mocks.after.mockImplementation(async () => ({ conversation: conv({ status: 'HUMAN' }), messages: [] }));
    renderChat();
    expect(await screen.findByText('Looking into it')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.getByRole('alertdialog', { name: 'Start a new chat' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep this chat' }));
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(screen.getByText('Looking into it')).toBeInTheDocument();
  });

  it('renders nothing when support chat is off for the workspace', async () => {
    mocks.availability.mockResolvedValue({ available: false });
    const { container } = renderChat();
    await waitFor(() => expect(mocks.availability).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    expect(mocks.current).not.toHaveBeenCalled();
  });

  it('shows the AI disclosure, sends a message and keeps it once the server has it', async () => {
    mocks.send.mockImplementation(async (body: string, clientKey: string) => ({ conversation: conv(), message: message('USER', body, clientKey) }));
    renderChat();
    expect(await screen.findByText(/Replies may come from an AI assistant first/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'How do I add a plant?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    // Shown at once as sending, then as the saved message (the bubble is replaced, not duplicated).
    await waitFor(() => expect(screen.queryByText('Sending…')).not.toBeInTheDocument());
    expect(screen.getAllByText('How do I add a plant?')).toHaveLength(1);
    expect(screen.getByTestId('support-status')).toHaveTextContent('an AI');
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it('marks a failed message and retries it with the same client key', async () => {
    mocks.send.mockRejectedValueOnce(new Error('offline'));
    mocks.send.mockImplementation(async (body: string, clientKey: string) => ({ conversation: conv(), message: message('USER', body, clientKey) }));
    renderChat();
    await screen.findByText(/Replies may come from an AI assistant first/);
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Help please' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(2));
    expect(mocks.send.mock.calls[1][1]).toBe(mocks.send.mock.calls[0][1]);
    await waitFor(() => expect(screen.queryByText('Not sent.')).not.toBeInTheDocument());
  });

  it('keeps an unsent draft in the tab', async () => {
    const first = renderChat();
    await screen.findByText(/Replies may come from an AI assistant first/);
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'half-written question' } });
    first.unmount();
    renderChat();
    expect(await screen.findByDisplayValue('half-written question')).toBeInTheDocument();
  });

  it('hands the chat to a person on request and shows what to expect', async () => {
    mocks.current.mockResolvedValue({ conversation: conv(), messages: [message('USER', 'My invoice is wrong'), message('BOT', 'Let me check.')] });
    mocks.human.mockResolvedValue({ conversation: conv({ status: 'WAITING_HUMAN', typicalFirstResponseMinutes: 45 }) });
    mocks.after.mockResolvedValue({ conversation: conv({ status: 'WAITING_HUMAN', typicalFirstResponseMinutes: 45 }), messages: [] });
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: /Talk to a person/ }));
    await waitFor(() => expect(mocks.human).toHaveBeenCalledWith('conv-1'));
    await waitFor(() => expect(screen.getByTestId('support-status')).toHaveTextContent('about 45 minutes'));
    expect(screen.getByText('Assistant (AI)')).toBeInTheDocument();
  });

  it('offers a rating and reopening once resolved', async () => {
    const resolved = conv({ status: 'RESOLVED', canReopen: true, resolvedAt: new Date().toISOString() });
    mocks.current.mockResolvedValue({ conversation: resolved, messages: [message('USER', 'Thanks')] });
    mocks.after.mockResolvedValue({ conversation: resolved, messages: [] });
    mocks.rate.mockResolvedValue({ conversation: { ...resolved, rating: 5 } });
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: '5 of 5' }));
    await waitFor(() => expect(mocks.rate).toHaveBeenCalledWith('conv-1', 5));
    expect(screen.getByRole('button', { name: 'Reopen this conversation' })).toBeInTheDocument();
  });

  it('polls for new messages while open and stops in a hidden tab', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mocks.current.mockResolvedValue({ conversation: conv(), messages: [message('USER', 'Hi')] });
      renderChat();
      await screen.findByText('Hi');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_100);
      });
      const calls = mocks.after.mock.calls.length;
      expect(calls).toBeGreaterThan(0);
      await act(async () => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(mocks.after.mock.calls.length).toBe(calls);
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      vi.useRealTimers();
    }
  });

  it('opens from the Support button with the unread count the server keeps', async () => {
    useSupportStore.setState({ open: false });
    const reply = message('AGENT', 'We are on it');
    mocks.current.mockResolvedValue({ conversation: conv({ status: 'HUMAN', unread: 1 }), messages: [reply] });
    mocks.after.mockResolvedValue({ conversation: conv({ status: 'HUMAN', unread: 1 }), messages: [] });
    renderChat();
    expect(mocks.read).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Support chat, new reply' }));
    expect(useSupportStore.getState().open).toBe(true);
    // Opening marks it read on the server, so the phone stops showing it as new.
    await waitFor(() => expect(mocks.read).toHaveBeenCalledWith('conv-1', reply.id));
    expect(mocks.read).toHaveBeenCalledTimes(1);
  });

  it('shows no badge for a reply already read on another device', async () => {
    useSupportStore.setState({ open: false });
    mocks.current.mockResolvedValue({ conversation: conv({ status: 'HUMAN', unread: 0 }), messages: [message('AGENT', 'We are on it')] });
    renderChat();
    expect(await screen.findByRole('button', { name: 'Support chat' })).toBeInTheDocument();
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it('always shows the Support button above Ask AI, even with no chat yet', async () => {
    useSupportStore.setState({ open: false });
    renderChat();
    const button = await screen.findByTestId('support-launcher');
    expect(button).toHaveAccessibleName('Support chat');
    expect(button.className).toContain('bottom-20');
    expect(button.className).toContain('right-5');
    fireEvent.click(button);
    expect(useSupportStore.getState().open).toBe(true);
  });

  it('hides the Support button while the assistant is open', async () => {
    useSupportStore.setState({ open: false });
    useAssistantStore.setState({ open: true });
    renderChat();
    await waitFor(() => expect(mocks.current).toHaveBeenCalled());
    expect(screen.queryByTestId('support-launcher')).not.toBeInTheDocument();
    act(() => useAssistantStore.setState({ open: false }));
    expect(await screen.findByTestId('support-launcher')).toBeInTheDocument();
  });

  it('closes the assistant when support opens', async () => {
    useSupportStore.setState({ open: false });
    useAssistantStore.setState({ open: true });
    renderChat();
    act(() => useSupportStore.getState().setOpen(true));
    await waitFor(() => expect(useAssistantStore.getState().open).toBe(false));
    expect(await screen.findByRole('dialog', { name: 'Support chat' })).toBeInTheDocument();
  });

  it('shows nothing where support chat is off', async () => {
    useSupportStore.setState({ open: false });
    mocks.availability.mockResolvedValue({ available: false });
    renderChat();
    await waitFor(() => expect(mocks.availability).toHaveBeenCalled());
    expect(screen.queryByTestId('support-launcher')).not.toBeInTheDocument();
  });

  it('formats the response expectation', () => {
    expect(humanMinutes(1)).toBe('1 minute');
    expect(humanMinutes(45)).toBe('45 minutes');
    expect(humanMinutes(150)).toBe('3 hours');
  });
});
