import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AiAssistant, FormattedReply, addAttachments, draftSummaryText } from './AiAssistant';
import { useAssistantStore } from '@/lib/assistant-store';
import { resetClientSessionState } from '@/lib/reset-session-state';

const mocks = vi.hoisted(() => ({ status: vi.fn(), ask: vi.fn(), askWithFiles: vi.fn(), approve: vi.fn(), cancel: vi.fn() }));
vi.mock('@/api/assistant', () => ({
  assistantApi: { status: mocks.status, ask: mocks.ask, askWithFiles: mocks.askWithFiles, approve: mocks.approve, cancel: mocks.cancel },
  ASSISTANT_HISTORY_LIMIT: 12,
}));

const fileOf = (name: string, type: string, size = 10) => {
  const file = new File(['x'.repeat(Math.min(size, 64))], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
};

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
    fireEvent.click(panel().getByRole('button', { name: 'Which products are low on stock?' }));
    expect(await panel().findByText('Here is how.')).toBeInTheDocument();
    expect(mocks.ask).toHaveBeenCalledWith('Which products are low on stock?', []);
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

describe('AiAssistant files and drafts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    useAssistantStore.setState({ open: false, turns: [] });
    mocks.status.mockResolvedValue({ available: true });
  });

  it('attaches files as removable chips and sends them with the message, keeping only their names', async () => {
    mocks.askWithFiles.mockResolvedValue({ status: 'ok', reply: 'I found 2 products.' });
    renderAssistant();
    openPanel();
    const input = screen.getByTestId('assistant-file-input');
    fireEvent.change(input, { target: { files: [fileOf('items.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), fileOf('bill.png', 'image/png')] } });
    const chips = panel().getByRole('list', { name: 'Attached files' });
    expect(within(chips).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(panel().getByRole('button', { name: 'Remove bill.png' }));
    expect(within(chips).getAllByRole('listitem')).toHaveLength(1);

    // Files alone can be sent.
    fireEvent.click(panel().getByRole('button', { name: 'Send' }));
    expect(await panel().findByText('I found 2 products.')).toBeInTheDocument();
    const [message, history, files] = mocks.askWithFiles.mock.calls[0];
    expect(message).toBe('');
    expect(history).toEqual([]);
    expect((files as File[]).map((f) => f.name)).toEqual(['items.xlsx']);
    expect(mocks.ask).not.toHaveBeenCalled();
    expect(useAssistantStore.getState().turns[0]).toEqual({ role: 'user', text: '', files: ['items.xlsx'] });
    expect(sessionStorage.getItem('softdigit:assistant:v1')).not.toContain('xxxx');
  });

  it('refuses files it cannot read, and too many or too big files', () => {
    const pdf = fileOf('a.pdf', 'application/pdf');
    const tooMany = addAttachments([pdf, pdf, pdf, pdf], [pdf, pdf]);
    expect(tooMany.files).toHaveLength(5);
    expect(tooMany.error).toMatch(/only 5 files/);
    expect(addAttachments([], [fileOf('run.exe', 'application/x-msdownload')]).error).toMatch(/isn't a file I can read/);
    expect(addAttachments([], [fileOf('big.png', 'image/png', 6 * 1024 * 1024)]).error).toMatch(/over 5 MB/);
    expect(addAttachments([], [fileOf('big.xlsx', 'application/octet-stream', 11 * 1024 * 1024)]).error).toMatch(/over 10 MB/);
    expect(addAttachments([], [fileOf('ok.csv', 'text/csv')]).error).toBeNull();
  });

  it('shows a draft with Approve, carries it out, and records the result', async () => {
    mocks.ask.mockResolvedValue({ status: 'ok', reply: 'Here is the draft.', sig: 's1', draft: { id: 'd1', number: 9, summary: '🆕 *New product draft*\nName: Bolt\n\nReply *approve* to create this product.' } });
    mocks.approve.mockResolvedValue({ status: 'ok', reply: '✅ Product created.' });
    renderAssistant();
    openPanel();
    type('Add a product called Bolt');
    fireEvent.click(panel().getByRole('button', { name: 'Send' }));
    const card = await panel().findByTestId('assistant-draft');
    expect(within(card).getByText(/Draft #9 — waiting for your approval/)).toBeInTheDocument();
    expect(within(card).getByText('New product draft').tagName).toBe('STRONG');
    expect(within(card).queryByText(/Reply/)).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Approve' }));
    expect(await panel().findByText('✅ Product created.')).toBeInTheDocument();
    expect(mocks.approve).toHaveBeenCalledWith('d1');
    expect(card).toHaveAttribute('data-state', 'approved');
    expect(within(card).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(useAssistantStore.getState().turns[1].draft?.state).toBe('approved');
  });

  it('cancels a draft, and only the newest waiting draft keeps its buttons', async () => {
    act(() => {
      useAssistantStore.setState({
        open: true,
        turns: [
          { role: 'assistant', text: 'First', draft: { id: 'old', number: 1, summary: 'Old PO', state: 'pending' } },
          { role: 'assistant', text: 'Second', draft: { id: 'new', number: 2, summary: 'New PO', state: 'pending' } },
        ],
      });
    });
    mocks.cancel.mockResolvedValue({ status: 'ok', reply: '🗑️ Task #2 cancelled. Nothing was created.' });
    renderAssistant();
    const [oldCard, newCard] = panel().getAllByTestId('assistant-draft');
    expect(within(oldCard).getAllByText(/replaced by a newer draft/i).length).toBeGreaterThan(0);
    expect(within(oldCard).queryByRole('button')).not.toBeInTheDocument();
    fireEvent.click(within(newCard).getByRole('button', { name: 'Cancel' }));
    expect(await panel().findByText(/Nothing was created/)).toBeInTheDocument();
    expect(mocks.cancel).toHaveBeenCalledWith('new');
    expect(newCard).toHaveAttribute('data-state', 'cancelled');
  });
});

describe('draftSummaryText', () => {
  it('turns WhatsApp *bold* into **bold** and drops the reply-approve line', () => {
    expect(draftSummaryText('*Draft*\nBuy: ₹10\n\nReply *approve* to create it.')).toBe('**Draft**\nBuy: ₹10');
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
