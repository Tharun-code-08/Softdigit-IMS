import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { EmailSenderDomainRow, EmailSendersResponse, OwnDomainSetup } from '@/hooks/use-email-senders';
import { OwnDomainCard } from './OwnDomainCard';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const BASE = '/settings/email-notifications/senders';
const setup = (over: Partial<OwnDomainSetup> = {}): OwnDomainSetup => ({
  domain: 'acme.in', method: 'ses_dkim', status: 'pending', verifiedForSending: false, dkimStatus: 'PENDING', mailFromStatus: null, checkedAt: null, error: null,
  records: [
    ...['a', 'b', 'c'].map((t) => ({ purpose: 'dkim' as const, type: 'CNAME' as const, host: `${t}tok._domainkey.acme.in`, value: `${t}tok.dkim.amazonses.com`, required: true })),
    { purpose: 'mail_from_mx' as const, type: 'MX' as const, host: 'bounce.acme.in', value: 'feedback-smtp.ap-south-1.amazonses.com', priority: 10, required: false },
    { purpose: 'dmarc' as const, type: 'TXT' as const, host: '_dmarc.acme.in', value: 'v=DMARC1; p=none;', required: false },
  ],
  ...over,
});
const row = (own: OwnDomainSetup): EmailSenderDomainRow => ({
  id: 'd-1', domain: own.domain, status: own.verifiedForSending ? 'VERIFIED' : 'PENDING', verifiedAt: null, dkimHost: 'h', dkimValue: 'v', method: 'ses_dkim', ownDomain: own, senders: [],
});
const response = (over: Partial<EmailSendersResponse> = {}): EmailSendersResponse => ({
  platform: { configured: true, from: 'no-reply@softdigitconsulting.com', replyTo: 'office@softdigitconsulting.com', bcc: '', guidance: '' },
  companyName: 'Acme', customDomains: [], publicSenders: [], primarySenderId: null,
  ownDomainSending: { enabled: true, allowed: true, canConnect: true },
  ...over,
});

function show(data: EmailSendersResponse) {
  vi.mocked(api.get).mockResolvedValue({ data });
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <OwnDomainCard />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

describe('Send from your own domain card', () => {
  it('is hidden until the platform switches the feature on', async () => {
    show(response({ ownDomainSending: { enabled: false, allowed: false, canConnect: true } }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(`${BASE}`));
    expect(screen.queryByTestId('own-domain')).toBeNull();
  });

  it('offers an upgrade on a plan without it, and no way to connect', async () => {
    show(response({ ownDomainSending: { enabled: true, allowed: false, canConnect: true } }));
    expect(await screen.findByRole('link', { name: 'Upgrade' })).toHaveAttribute('href', '/upgrade');
    expect(screen.queryByLabelText('Your domain')).toBeNull();
  });

  it('tells a non-owner that the owner connects the domain', async () => {
    show(response({ ownDomainSending: { enabled: true, allowed: true, canConnect: false } }));
    expect(await screen.findByText('Only the workspace owner can connect a domain.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Your domain')).toBeNull();
  });

  it('connects the typed domain', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: setup() });
    const user = show(response());
    await user.type(await screen.findByLabelText('Your domain'), '  acme.in ');
    await user.click(screen.getByRole('button', { name: 'Connect domain' }));
    expect(api.post).toHaveBeenCalledWith(`${BASE}/own-domain`, { domain: 'acme.in' });
  });

  it('shows the three records to publish and keeps the optional ones out of the way', async () => {
    show(response({ customDomains: [row(setup())] }));
    const card = await screen.findByTestId('own-domain-acme.in');
    expect(card).toHaveTextContent('Waiting for DNS');
    expect(screen.getByText('atok._domainkey.acme.in')).toBeInTheDocument();
    expect(screen.getByText('ctok.dkim.amazonses.com')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Copy host / })).toHaveLength(5);
    expect(screen.getByText('Recommended records').closest('details')).not.toHaveAttribute('open');
  });

  it('checks the domain on request, and reports whether it was found', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: setup() });
    const user = show(response({ customDomains: [row(setup())] }));
    await user.click(await screen.findByRole('button', { name: 'Check now' }));
    expect(api.post).toHaveBeenCalledWith(`${BASE}/domains/acme.in/ses/check`);
  });

  it('says what to do when the records were never found', async () => {
    show(response({ customDomains: [row(setup({ status: 'failed', error: 'The provider could not find the DKIM records. Check that all three CNAME records are published.' }))] }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/CNAME records/);
    expect(screen.getByText('Not found')).toBeInTheDocument();
  });

  it('offers to start again for a domain whose records were never found, and only then', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: setup() });
    const user = show(response({ customDomains: [row(setup({ status: 'failed', error: 'not found' }))] }));
    await user.click(await screen.findByRole('button', { name: 'Start again' }));
    expect(api.post).toHaveBeenCalledWith(`${BASE}/domains/acme.in/ses/restart`);
    cleanup();
    show(response({ customDomains: [row(setup())] }));
    await screen.findByTestId('own-domain-acme.in');
    expect(screen.queryByRole('button', { name: 'Start again' })).toBeNull();
  });

  it('shows a verified domain as ready, with nothing left to publish', async () => {
    show(response({ customDomains: [row(setup({ status: 'verified', verifiedForSending: true }))] }));
    const card = await screen.findByTestId('own-domain-acme.in');
    expect(card).toHaveTextContent('Verified');
    expect(card).toHaveTextContent('Add an address on acme.in');
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
  });

  it('asks before disconnecting', async () => {
    vi.mocked(api.delete).mockResolvedValue({ data: {} });
    const user = show(response({ customDomains: [row(setup())] }));
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
    expect(api.delete).not.toHaveBeenCalled();
    // Only the dialog's own button is reachable while it is open: the page behind it is hidden.
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Disconnect acme.in?');
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`${BASE}/domains/acme.in/ses`));
  });

  it('leaves older TXT-record domains to the sender list', async () => {
    show(response({ customDomains: [{ ...row(setup()), method: 'txt_token', ownDomain: null }] }));
    await screen.findByTestId('own-domain');
    expect(screen.queryByTestId('own-domain-acme.in')).toBeNull();
  });
});
