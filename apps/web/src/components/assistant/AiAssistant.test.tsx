import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AiAssistant, FormattedReply, fromWhatsApp } from './AiAssistant';
import { useAssistantStore } from '@/lib/assistant-store';
import { resetClientSessionState } from '@/lib/reset-session-state';

const mocks = vi.hoisted(() => ({ status: vi.fn(), ask: vi.fn(), draft: vi.fn(), approve: vi.fn(), cancel: vi.fn(), attachFile: vi.fn(), fileProgress: vi.fn() }));
vi.mock('@/api/assistant', () => ({
  assistantApi: { status: mocks.status, ask: mocks.ask, draft: mocks.draft, approve: mocks.approve, cancel: mocks.cancel, attachFile: mocks.attachFile, fileProgress: mocks.fileProgress },
  ASSISTANT_HISTORY_LIMIT: 12,
}));

const renderAssistant = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><AiAssistant /></QueryClientProvider></MemoryRouter>);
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

  describe('attached files (AI-2)', () => {
    const fileCard = { id: 'task-9', taskNumber: 9, type: 'data_import.confirm', summary: 'Add 2 suppliers from vendors.csv.', status: 'WAITING_APPROVAL', createdAt: '2026-12-02T00:00:00.000Z' };
    beforeEach(() => {
      vi.clearAllMocks();
      sessionStorage.clear();
      useAssistantStore.setState({ open: false, turns: [] });
      mocks.status.mockResolvedValue({ available: true });
      mocks.draft.mockResolvedValue(null);
    });
    const pick = (name = 'vendors.csv') => fireEvent.change(screen.getByTestId('ai-assistant-file'), { target: { files: [new File(['a,b'], name, { type: 'text/csv' })] } });

    it('sends the file with the typed note, waits while it is checked, and shows the card', async () => {
      mocks.attachFile.mockResolvedValueOnce({ status: 'checking', reply: 'Checking', importId: 'imp-1' });
      mocks.fileProgress.mockResolvedValueOnce({ status: 'draft', reply: fileCard.summary, importId: 'imp-1', draft: fileCard, link: '/imports/imp-1' });
      renderAssistant();
      openPanel();
      type('these are my suppliers');
      pick();
      const card = within(await screen.findByTestId('ai-assistant-draft'));
      expect(card.getByText('Add 2 suppliers from vendors.csv.')).toBeInTheDocument();
      expect(mocks.attachFile).toHaveBeenCalledWith(expect.any(File), 'these are my suppliers', expect.any(String));
      expect(mocks.fileProgress).toHaveBeenCalledWith('imp-1');
      expect(useAssistantStore.getState().turns[0]).toEqual({ role: 'user', text: 'these are my suppliers\n(Attached vendors.csv)' });
      expect(panel().getByRole('link', { name: 'Open this import' })).toHaveAttribute('href', '/imports/imp-1');
    });

    it('shows why a file cannot be added, and works without an AI provider', async () => {
      mocks.status.mockResolvedValue({ available: false });
      mocks.attachFile.mockResolvedValueOnce({ status: 'problem', reply: 'This looks like a list of products, but it has no column for Category.', link: '/imports' });
      renderAssistant();
      openPanel();
      await panel().findByText(/You can still attach a spreadsheet/);
      expect(panel().getByRole('button', { name: 'Attach an Excel or CSV file' })).toBeEnabled();
      pick('items.csv');
      expect(await panel().findByText('This looks like a list of products, but it has no column for Category.')).toBeInTheDocument();
      expect(panel().getByRole('link', { name: 'Open Data import' })).toHaveAttribute('href', '/imports');
      expect(screen.queryByTestId('ai-assistant-draft')).not.toBeInTheDocument();
    });

    it('takes photos and PDFs when the server reads them, and shows the answer and its card (AI-3)', async () => {
      mocks.status.mockResolvedValue({ available: true, readsDocuments: true });
      const grCard = { ...fileCard, id: 'task-11', taskNumber: 11, type: 'purchase.create_gr', summary: 'Receive 10 pens from Acme' };
      mocks.attachFile.mockResolvedValueOnce({ kind: 'document', status: 'ok', reply: 'A bill from Acme for ₹1,200. I drafted the goods receipt.', sig: 'sig-1', draft: grCard });
      renderAssistant();
      openPanel();
      const button = await panel().findByRole('button', { name: 'Attach a file, photo or PDF' });
      expect(screen.getByTestId('ai-assistant-file')).toHaveAttribute('accept', '.csv,.xlsx,.xls,.jpg,.jpeg,.png,.webp,.pdf');
      expect(button).toBeEnabled();
      fireEvent.change(screen.getByTestId('ai-assistant-file'), { target: { files: [new File(['x'], 'bill.jpg', { type: 'image/jpeg' })] } });
      expect(await panel().findByText('A bill from Acme for ₹1,200. I drafted the goods receipt.')).toBeInTheDocument();
      expect(within(screen.getByTestId('ai-assistant-draft')).getByText('Receive 10 pens from Acme')).toBeInTheDocument();
      expect(mocks.fileProgress).not.toHaveBeenCalled();
      // A signed answer is kept as trusted history.
      expect(useAssistantStore.getState().turns.at(-1)).toEqual({ role: 'assistant', text: 'A bill from Acme for ₹1,200. I drafted the goods receipt.', sig: 'sig-1' });
    });

    it('offers only spreadsheets when the server cannot read documents', async () => {
      renderAssistant();
      openPanel();
      await panel().findByRole('button', { name: 'Attach an Excel or CSV file' });
      expect(screen.getByTestId('ai-assistant-file')).toHaveAttribute('accept', '.csv,.xlsx,.xls');
    });
  });
});
