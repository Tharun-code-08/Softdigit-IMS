import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { EmailSenderRow, EmailSendersResponse } from '@/hooks/use-email-senders';
import { SenderEmailPreferencesPanel } from './SenderEmailPreferencesPanel';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const sender = { id: 's-1', email: 'sales@acme.in', displayName: 'Acme', status: 'VERIFIED', isPrimary: true, isPublicDomain: false, smtpConfigured: false } as EmailSenderRow;
const senders = {
  platform: { from: 'office@softdigit.test', replyTo: 'office@softdigit.test', configured: true, guidance: '' },
  customDomains: [{ id: 'd-1', domain: 'acme.in', status: 'VERIFIED', senders: [sender] }],
  publicSenders: [],
} as unknown as EmailSendersResponse;

describe("Setting up a company's own mail server", () => {
  it.each([
    ['465', true],
    ['587', false],
  ])('port %s is tested with TLS from the start: %s', async (port, secure) => {
    vi.mocked(api.get).mockResolvedValue({ data: { data: senders } });
    vi.mocked(api.post).mockResolvedValue({ data: { data: {} } });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SenderEmailPreferencesPanel />
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Configure SMTP' }));
    const portField = screen.getByPlaceholderText('587');
    await userEvent.clear(portField);
    await userEvent.type(portField, port);
    await userEvent.type(screen.getByPlaceholderText('Gmail App Password'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: 'Test & save' }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/settings/email-notifications/senders/s-1/smtp/test', expect.objectContaining({ port: Number(port), secure })),
    );
  });
});
