import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AiAssistant, FormattedReply } from './AiAssistant';
import { useAssistantStore } from '@/lib/assistant-store';
import { resetClientSessionState } from '@/lib/reset-session-state';

const mocks = vi.hoisted(() => ({ status: vi.fn(), ask: vi.fn() }));
vi.mock('@/api/assistant', () => ({ assistantApi: { status: mocks.status, ask: mocks.ask }, ASSISTANT_HISTORY_LIMIT: 12 }));

const renderAssistant = () => render(<QueryClientProvider client={new QueryClient()}><AiAssistant /></QueryClientProvider>);
const openPanel = () => fireEvent.click(screen.getByRole('button', { name: 'Open AI assistant' }));
const panel = () => within(screen.getByTestId('ai-assistant-panel'));
const type = (text: string) => fireEvent.change(screen.getByLabelText('Ask the AI assistant'), { target: { value: text } });

describe('AiAssistant', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    useAssistantStore.setState({ open: false, turns: [] });
    mocks.status.mockResolvedValue({ available: true });
  });

  it('sits in the corner and opens and closes the panel', () => {
    renderAssistant();
    const button = screen.getByRole('button', { name: 'Open AI assistant' });
    expect(button).toHaveAttribute('data-tour', 'ai-assistant');
    expect(button.className).toMatch(/fixed bottom-5 right-5/);
    openPanel();
    expect(screen.getByRole('dialog', { name: 'AI assistant' })).toBeInTheDocument();
    fireEvent.click(panel().getByRole('button', { name: 'Close AI assistant' }));
    expect(screen.queryByTestId('ai-assistant-panel')).not.toBeInTheDocument();
  });

  it('asks a question and shows the answer, sending the earlier turns', async () => {
    mocks.ask.mockResolvedValueOnce({ status: 'ok', reply: 'You have **3** low-stock items:\n- Sugar\n- Tea', sig: 'signed-1' });
    mocks.ask.mockResolvedValueOnce({ status: 'ok', reply: 'Sugar has 4 left.' });
    renderAssistant();
    openPanel();
    type('What is low on stock?');
    fireEvent.click(panel().getByRole('button', { name: 'Send' }));
    expect(await panel().findByText('3')).toBeInTheDocument();
    expect(mocks.ask).toHaveBeenCalledWith('What is low on stock?', []);
    expect(panel().getByText('Sugar').tagName).toBe('LI');

    type('And sugar?');
    fireEvent.keyDown(screen.getByLabelText('Ask the AI assistant'), { key: 'Enter' });
    expect(await panel().findByText('Sugar has 4 left.')).toBeInTheDocument();
    expect(mocks.ask).toHaveBeenLastCalledWith('And sugar?', [
      { role: 'user', text: 'What is low on stock?' },
      { role: 'assistant', text: 'You have **3** low-stock items:\n- Sugar\n- Tea', sig: 'signed-1' },
    ]);
  });

  it('sends a suggested question with one click', async () => {
    mocks.ask.mockResolvedValue({ status: 'ok', reply: 'Here is how.' });
    renderAssistant();
    openPanel();
    fireEvent.click(panel().getByRole('button', { name: 'How do I receive stock from a supplier?' }));
    expect(await panel().findByText('Here is how.')).toBeInTheDocument();
    expect(mocks.ask).toHaveBeenCalledWith('How do I receive stock from a supplier?', []);
  });

  it('shows a failure with Try again, which asks once more', async () => {
    mocks.ask.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({ status: 'ok', reply: 'Back online.' });
    renderAssistant();
    openPanel();
    type('Sales today?');
    fireEvent.click(panel().getByRole('button', { name: 'Send' }));
    const alert = await panel().findByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await panel().findByText('Back online.')).toBeInTheDocument();
    expect(mocks.ask).toHaveBeenCalledTimes(2);
    expect(panel().getAllByText('Sales today?')).toHaveLength(1);
  });

  it('explains when the assistant is not set up and disables the input', async () => {
    mocks.status.mockResolvedValue({ available: false });
    renderAssistant();
    openPanel();
    expect(await panel().findByText(/isn’t set up yet/)).toBeInTheDocument();
    expect(screen.getByLabelText('Ask the AI assistant')).toBeDisabled();
  });

  it('keeps the chat across remounts (page changes) and clears it with New chat', async () => {
    mocks.ask.mockResolvedValue({ status: 'ok', reply: 'Hello there.' });
    const first = renderAssistant();
    openPanel();
    type('Hi');
    fireEvent.click(panel().getByRole('button', { name: 'Send' }));
    await panel().findByText('Hello there.');
    first.unmount();
    renderAssistant();
    expect(panel().getByText('Hello there.')).toBeInTheDocument();
    fireEvent.click(panel().getByRole('button', { name: /New chat/ }));
    await waitFor(() => expect(panel().queryByText('Hello there.')).not.toBeInTheDocument());
    expect(sessionStorage.getItem('softdigit:assistant:v1')).toBe('[]');
  });

  it('forgets the chat on sign-out', () => {
    act(() => {
      useAssistantStore.getState().add({ role: 'user', text: 'secret numbers' });
      useAssistantStore.getState().setOpen(true);
    });
    resetClientSessionState();
    expect(useAssistantStore.getState()).toMatchObject({ open: false, turns: [] });
    expect(sessionStorage.getItem('softdigit:assistant:v1')).toBe('[]');
  });
});

describe('FormattedReply', () => {
  it('renders bold and bullets as elements, never as HTML', () => {
    render(<FormattedReply text={'**Total** <b>x</b>\n- one\n- two'} />);
    expect(screen.getByText('Total').tagName).toBe('STRONG');
    expect(screen.getByText(/<b>x<\/b>/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['one', 'two']);
  });
});
