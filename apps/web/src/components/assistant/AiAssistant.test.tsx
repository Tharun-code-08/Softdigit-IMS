import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AiAssistant, FormattedReply, fromWhatsApp } from './AiAssistant';
import { useAssistantStore } from '@/lib/assistant-store';
import { resetClientSessionState } from '@/lib/reset-session-state';

const mocks = vi.hoisted(() => ({ status: vi.fn(), ask: vi.fn(), draft: vi.fn(), approve: vi.fn(), cancel: vi.fn() }));
vi.mock('@/api/assistant', () => ({ assistantApi: { status: mocks.status, ask: mocks.ask, draft: mocks.draft, approve: mocks.approve, cancel: mocks.cancel }, ASSISTANT_HISTORY_LIMIT: 12 }));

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
    mocks.draft.mockResolvedValue(null);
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

  describe('drafts (AI-1)', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      sessionStorage.clear();
      useAssistantStore.setState({ open: false, turns: [] });
      mocks.status.mockResolvedValue({ available: true });
      mocks.draft.mockResolvedValue(null);
    });
    const draft = { id: 'task-1', taskNumber: 7, type: 'partner.create_supplier', summary: '🏭 *New supplier draft*\nName: Fresh Farms', status: 'WAITING_APPROVAL' as const, createdAt: '2026-12-02T00:00:00.000Z' };

    it('shows a draft from the reply as a card, and Approve does it and says so', async () => {
      mocks.ask.mockResolvedValueOnce({ status: 'ok', reply: 'Your draft is ready below.', sig: 's1', draft });
      mocks.approve.mockResolvedValueOnce({ status: 'COMPLETED', reply: '✅ Supplier *Fresh Farms* created.' });
      renderAssistant();
      openPanel();
      type('Add supplier Fresh Farms');
      fireEvent.click(panel().getByRole('button', { name: 'Send' }));
      const card = within(await screen.findByTestId('ai-assistant-draft'));
      expect(card.getByText('Draft #7 · waiting for you')).toBeInTheDocument();
      expect(card.getByText('New supplier draft').tagName).toBe('STRONG');
      fireEvent.click(card.getByRole('button', { name: 'Approve' }));
      await waitFor(() => expect(mocks.approve).toHaveBeenCalledWith('task-1'));
      expect(await panel().findByText('Fresh Farms', { selector: 'strong' })).toBeInTheDocument();
      expect(screen.queryByTestId('ai-assistant-draft')).not.toBeInTheDocument();
      // The outcome is shown but not trusted as history (no signature).
      expect(useAssistantStore.getState().turns.at(-1)).toEqual({ role: 'assistant', text: '✅ Supplier **Fresh Farms** created.' });
    });

    it('restores a waiting draft when the panel opens, and Cancel discards it', async () => {
      mocks.draft.mockResolvedValueOnce(draft);
      mocks.cancel.mockResolvedValueOnce({ status: 'CANCELLED', reply: '🗑️ Task #7 cancelled. Nothing was created.' });
      renderAssistant();
      openPanel();
      const card = within(await screen.findByTestId('ai-assistant-draft'));
      fireEvent.click(card.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith('task-1'));
      expect(await panel().findByText('🗑️ Task #7 cancelled. Nothing was created.')).toBeInTheDocument();
      expect(mocks.approve).not.toHaveBeenCalled();
    });

    it('turns WhatsApp bold into the panel’s bold, leaving other stars alone', () => {
      expect(fromWhatsApp('🏭 *New supplier draft*\nTotal: *₹1,200*')).toBe('🏭 **New supplier draft**\nTotal: **₹1,200**');
      expect(fromWhatsApp('2 * 3 = 6')).toBe('2 * 3 = 6');
    });
  });
});
