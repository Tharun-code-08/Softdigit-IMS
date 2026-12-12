import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { ComposeEmailDialog, parseAddressList } from './ComposeEmailDialog';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
afterEach(cleanup);

const draft = {
  to: 'buyer@acme.test',
  cc: ['boss@acme.test'],
  bcc: [],
  subject: 'Invoice INV-1 from Acme',
  text: 'Dear Buyer',
  html: '<p>Dear Buyer</p>',
  documentNumber: 'INV-1',
  suggestions: ['buyer@acme.test', 'accounts@acme.test'],
  sender: { mode: 'relay', label: 'Acme via SoftdigitIMS', replyTo: 'shop@acme.test' },
  warnings: [] as string[],
};

function setup(over: Partial<typeof draft> = {}) {
  vi.mocked(api.post).mockImplementation(async (url: string) => {
    if (url.includes('draft=true')) return { data: { data: { sent: false, emailStatus: 'draft', draft: { ...draft, ...over } } } };
    return { data: { data: { sent: true, to: 'buyer@acme.test', sentVia: 'relay' } } };
  });
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <ComposeEmailDialog kind="invoice" id="inv-1" open onOpenChange={onOpenChange} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), onOpenChange };
}

describe('parseAddressList', () => {
  it('splits on commas, semicolons, spaces and new lines', () => {
    expect(parseAddressList('a@x.test, b@x.test;c@x.test\nd@x.test  ')).toEqual(['a@x.test', 'b@x.test', 'c@x.test', 'd@x.test']);
    expect(parseAddressList('')).toEqual([]);
  });
});

describe('ComposeEmailDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the standard email, who it is sent as, and the addresses on the record', async () => {
    setup();
    expect(await screen.findByDisplayValue('buyer@acme.test')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Invoice INV-1 from Acme')).toBeInTheDocument();
    expect(screen.getByText('Acme via SoftdigitIMS')).toBeInTheDocument();
    expect(screen.getByText(/replies go to shop@acme.test/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'accounts@acme.test' })).toBeInTheDocument();
    expect(screen.getByText(/Always copied.*boss@acme.test/)).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/invoices/inv-1/send?draft=true', {});
  });

  it('sends the standard email with an empty body when nothing was changed', async () => {
    const { user, onOpenChange } = setup();
    await screen.findByDisplayValue('buyer@acme.test');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(api.post).toHaveBeenLastCalledWith('/invoices/inv-1/send', {});
  });

  it('sends only what was changed: another recipient, copies, a subject and a note', async () => {
    const { user } = setup();
    await screen.findByDisplayValue('buyer@acme.test');
    await user.click(screen.getByRole('button', { name: 'accounts@acme.test' }));
    await user.type(screen.getByLabelText('Cc'), 'peer@acme.test, other@acme.test');
    await user.clear(screen.getByLabelText('Subject'));
    await user.type(screen.getByLabelText('Subject'), 'Overdue invoice');
    await user.type(screen.getByLabelText(/Note/), 'Please pay by Friday');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenLastCalledWith('/invoices/inv-1/send', {
        to: 'accounts@acme.test',
        cc: ['peer@acme.test', 'other@acme.test'],
        subject: 'Overdue invoice',
        message: 'Please pay by Friday',
      }),
    );
  });

  it('will not send without a recipient', async () => {
    const { user } = setup();
    await screen.findByDisplayValue('buyer@acme.test');
    await user.clear(screen.getByLabelText('To'));
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  describe('a customer or supplier with no email address on record', () => {
    const noAddress = {
      to: '',
      suggestions: [] as string[],
      warnings: ['No email address is saved on the record. Type the address to send this to; it is used for this email only and is not saved.'],
    };

    it('opens with an empty To and the server\'s warning, and will not send until an address is typed', async () => {
      const { user } = setup(noAddress);
      const to = await screen.findByLabelText('To');
      expect(to).toHaveValue('');
      expect(to).toHaveAttribute('placeholder', 'name@example.com');
      expect(screen.getByRole('alert')).toHaveTextContent('No email address is saved on the record');
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

      // Something that is not an address does not enable Send; the server would refuse it anyway.
      await user.type(to, 'not-an-address');
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('title', 'Enter a valid email address to send it to.');
    });

    it('sends to the address typed, as the only change from the standard email', async () => {
      const { user, onOpenChange } = setup(noAddress);
      await user.type(await screen.findByLabelText('To'), 'Walk.In@Shop.test');
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
      await user.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(api.post).toHaveBeenLastCalledWith('/invoices/inv-1/send', { to: 'Walk.In@Shop.test' });
    });

    it('offers the addresses of the record\'s contacts to pick from', async () => {
      const { user } = setup({ ...noAddress, suggestions: ['accounts@acme.test'] });
      await user.click(await screen.findByRole('button', { name: 'accounts@acme.test' }));
      expect(screen.getByLabelText('To')).toHaveValue('accounts@acme.test');
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
    });
  });

  it('shows a preview of the email with the changes, and warnings from the server', async () => {
    const { user } = setup({ warnings: ['bad@acme.test no longer receives email from your workspace and will be left out.'] });
    await screen.findByDisplayValue('buyer@acme.test');
    expect(screen.getByRole('alert')).toHaveTextContent('bad@acme.test no longer receives email');
    await user.type(screen.getByLabelText(/Note/), 'Hello');
    await user.click(screen.getByRole('tab', { name: 'Preview' }));
    const frame = await screen.findByTitle('Email preview');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(api.post).toHaveBeenLastCalledWith('/invoices/inv-1/send?draft=true', { message: 'Hello' });
  });
});
