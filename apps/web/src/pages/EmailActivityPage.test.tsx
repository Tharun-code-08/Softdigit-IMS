import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { EmailActivityPage, emailDocumentPath, typeLabel } from './EmailActivityPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(cleanup);

const row = {
  id: 'm1',
  entityType: 'invoice',
  entityId: 'i1',
  documentNumber: 'INV-00015',
  templateId: 'invoice_created',
  recipient: 'buyer@x.in',
  cc: 1,
  bcc: 0,
  subject: 'Invoice INV-00015 from Acme',
  status: 'FAILED',
  failureCode: 'SUPPRESSED',
  lastError: 'Address is on the workspace blocked list',
  trigger: 'MANUAL',
  attempts: 1,
  senderMode: 'relay',
  attachmentFilename: 'INV-00015.pdf',
  nextRetryAt: null,
  sentAt: null,
  deliveredAt: null,
  createdAt: '2026-12-10T06:00:00Z',
};
const okRow = { ...row, id: 'm2', documentNumber: 'INV-00016', subject: 'Invoice INV-00016 from Acme', status: 'DELIVERED', failureCode: null, lastError: null, sentAt: '2026-12-10T06:05:00Z', deliveredAt: '2026-12-10T06:05:09Z' };
const page = (items: unknown[], nextCursor: string | null = null) => ({ data: { data: { items, nextCursor, counts: { failed: 1, queued: 0, blocked: 2 }, types: ['invoice', 'purchase-order'] } } });
const detail = { ...row, cc: ['accounts@x.in'], bcc: [], html: '<p>Dear Kumar</p><script>alert(1)</script>', text: 'Dear Kumar', contentCleared: false, canRetry: true, messageId: null, retryCount: 0 };

function respond(map: Record<string, unknown>) {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (!(url in map)) throw new Error(`unexpected GET ${url}`);
    return map[url] as never;
  });
}

function setup() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <EmailActivityPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => vi.clearAllMocks());

describe('Email activity', () => {
  it('lists emails with their status, and says what to do about a failure', async () => {
    respond({ '/email-activity': page([row, okRow]) });
    setup();
    expect(await screen.findByText('Invoice INV-00016 from Acme')).toBeInTheDocument();
    expect(screen.getByText('Delivered', { selector: 'div' })).toBeInTheDocument();
    expect(screen.getByTestId('email-failures')).toHaveTextContent('1 email failed');
    expect(screen.getByTestId('email-failures')).toHaveTextContent('2 addresses are blocked');
    // The table row explains the failure in words, not only the raw error.
    expect(screen.getByText(/bounced or reported an earlier email/)).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Purchase order' })).toHaveValue('purchase-order');
  });

  it('sends the chosen filters, and pages with the cursor', async () => {
    respond({ '/email-activity': page([row], 'c1') });
    const user = setup();
    await screen.findByText('Invoice INV-00015 from Acme');
    await user.selectOptions(screen.getByLabelText('Status'), 'failed');
    await user.type(screen.getByLabelText('Recipient, document number or subject'), 'buyer');
    await user.click(screen.getByRole('button', { name: 'Show' }));
    await screen.findByText('Invoice INV-00015 from Acme');
    expect(api.get).toHaveBeenLastCalledWith('/email-activity', { params: { status: 'failed', q: 'buyer' } });

    vi.mocked(api.get).mockResolvedValueOnce(page([okRow]) as never);
    await user.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Invoice INV-00016 from Acme')).toBeInTheDocument();
    expect(api.get).toHaveBeenLastCalledWith('/email-activity', { params: { status: 'failed', q: 'buyer', cursor: 'c1' } });
  });

  it('opens an email: its content runs nowhere, and a failed one can be tried again', async () => {
    respond({ '/email-activity': page([row]), '/email-activity/m1': { data: { data: detail } } });
    vi.mocked(api.post).mockResolvedValue({ data: { data: { ok: true, status: 'SENT', message: 'Sent' } } });
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Invoice INV-00015 from Acme' }));
    const frame = await screen.findByTitle('Email content');
    // An empty sandbox: no scripts, no navigation, no access to this page.
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame).toHaveAttribute('srcdoc', expect.stringContaining('Dear Kumar'));
    expect(screen.getByText('accounts@x.in')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open invoice INV-00015/ })).toHaveAttribute('href', '/invoices/i1');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(api.post).toHaveBeenCalledWith('/email-activity/m1/retry');
  });

  it('opens an email from anywhere on its row', async () => {
    respond({ '/email-activity': page([row]), '/email-activity/m1': { data: { data: detail } } });
    const user = setup();
    await user.click(await screen.findByText('buyer@x.in'));
    expect(await screen.findByTitle('Email content')).toBeInTheDocument();
  });

  it('says so when the text of an old email is no longer kept, and offers no retry', async () => {
    respond({ '/email-activity': page([okRow]), '/email-activity/m2': { data: { data: { ...detail, id: 'm2', status: 'DELIVERED', html: null, text: null, contentCleared: true, canRetry: false } } } });
    const user = setup();
    await user.click(await screen.findByRole('button', { name: 'Invoice INV-00016 from Acme' }));
    expect(await screen.findByText(/no longer kept/)).toBeInTheDocument();
    expect(screen.queryByTitle('Email content')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('lists blocked addresses and unblocks one', async () => {
    respond({
      '/email-activity': page([row]),
      '/email-activity/blocked': { data: { data: [{ id: 'b1', email: 'gone@x.in', reason: 'BOUNCE', detail: null, createdAt: '2026-12-09T06:00:00Z' }] } },
    });
    vi.mocked(api.delete).mockResolvedValue({ data: { data: { ok: true } } });
    const user = setup();
    await screen.findByText('Invoice INV-00015 from Acme');
    await user.click(screen.getByRole('tab', { name: /Blocked addresses/ }));
    const item = (await screen.findByText('gone@x.in')).closest('li') as HTMLElement;
    expect(within(item).getByText(/Bounced/)).toBeInTheDocument();
    await user.click(within(item).getByRole('button', { name: 'Unblock' }));
    expect(api.delete).toHaveBeenCalledWith('/email-activity/blocked/b1');
  });

  it('sends a test email', async () => {
    respond({ '/email-activity': page([okRow]) });
    vi.mocked(api.post).mockResolvedValue({ data: { data: { to: 'owner@x.in', from: 'billing@x.in' } } });
    const user = setup();
    await screen.findByText('Invoice INV-00016 from Acme');
    await user.click(screen.getByRole('button', { name: 'Send test email' }));
    expect(api.post).toHaveBeenCalledWith('/settings/email-log/test');
  });

  it('names kinds readably and links an email to its document', () => {
    expect(typeLabel('purchase-order')).toBe('Purchase order');
    expect(emailDocumentPath('invoice', 'i1')).toBe('/invoices/i1');
    expect(emailDocumentPath('payment', 'p1')).toBe('/payments/p1');
    expect(emailDocumentPath('statement', null)).toBeNull();
  });
});
