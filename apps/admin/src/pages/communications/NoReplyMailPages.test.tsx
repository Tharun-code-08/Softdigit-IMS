import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NAV_GROUPS } from '@/lib/navigation';
import { commsApi, type MailPerson, type NoReplyMail, type NoReplyMailDetail, type NoReplyMailPage as Page } from '@/lib/ops-api';
import { dayBoundary, NoReplyMailPage } from './NoReplyMailPage';
import { PeoplePage, PersonPage } from './PeoplePage';
import { mailFrameDocument, templateNote } from './shared';
import { choose } from '@/test/choose';

const CO = '5d1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';
const ID = '0b5a3c2e-1111-4111-8111-111111111111';

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function wrap(ui: React.ReactNode, path = '/', route = '*') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={ui} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const mail = (over: Partial<NoReplyMail> = {}): NoReplyMail => ({
  source: 'system',
  id: ID,
  createdAt: '2026-12-05T10:00:00Z',
  type: 'business',
  template: 'dunning',
  recipient: 'Payables@Customer.example',
  subject: 'Payment reminder: INV-42',
  companyId: CO,
  companyName: 'Acme Traders',
  status: 'BOUNCED',
  failureCode: 'PROVIDER_REJECTED',
  sentAt: '2026-12-05T10:00:01Z',
  deliveredAt: null,
  documentNumber: null,
  entityType: null,
  ...over,
});

const page = (items: NoReplyMail[], over: Partial<Page> = {}): Page => ({
  from: '2026-11-05T00:00:00Z',
  to: '2026-12-06T00:00:00Z',
  retentionDays: 400,
  bodyDays: 90,
  logDays: { documents: 400, other: 180 },
  byStatus: { QUEUED: 1, SENT: 3, DELIVERED: 10, FAILED: 1, SUPPRESSED: 1, BOUNCED: 2, COMPLAINED: 0 },
  items,
  nextCursor: null,
  ...over,
});

const detail = (over: Partial<NoReplyMailDetail> = {}): NoReplyMailDetail => ({
  source: 'system',
  id: ID,
  type: 'business',
  template: 'dunning',
  status: 'BOUNCED',
  failureCode: 'PROVIDER_REJECTED',
  failureReason: 'Not delivered: smtp; 550 5.1.1 user unknown',
  attempts: 1,
  createdAt: '2026-12-05T10:00:00Z',
  sentAt: '2026-12-05T10:00:01Z',
  deliveredAt: null,
  updatedAt: '2026-12-05T10:01:00Z',
  from: { email: 'no-reply@softdigitconsulting.com', name: 'Acme Traders via SoftdigitIMS' },
  replyTo: 'owner@acme.example',
  to: 'Payables@Customer.example',
  cc: [],
  bcc: [],
  subject: 'Payment reminder: INV-42',
  companyId: CO,
  companyName: 'Acme Traders',
  document: null,
  attachments: [],
  timeline: [
    { at: '2026-12-05T10:00:00Z', event: 'created', label: 'Logged' },
    { at: '2026-12-05T10:00:01Z', event: 'sent', label: 'Accepted by the mail provider' },
    { at: '2026-12-05T10:01:00Z', event: 'bounced', label: 'Bounced' },
  ],
  body: { html: '<p>INV-42 is overdue.</p>', imageOrigins: ['https://app.softdigitconsulting.com'] },
  bodyNote: { code: 'shown', text: 'Shown as it was sent, with links and outside images removed.' },
  ...over,
});

describe('navigation', () => {
  it('lists No-reply mail and People first under Communications', () => {
    const items = NAV_GROUPS.find((g) => g.label === 'Communications')?.items ?? [];
    expect(items.slice(0, 2)).toEqual([
      { to: '/communications/no-reply', label: 'No-reply mail' },
      { to: '/communications/people', label: 'People' },
    ]);
  });
});

describe('No-reply mail', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('lists mail with full addresses and the tiles, and filters by type, status and workspace', async () => {
    const list = vi.spyOn(commsApi, 'noReplyMail').mockResolvedValue(page([mail(), mail({ source: 'business', id: 'b1', type: 'business', template: 'invoice_created', recipient: 'buyer@shop.example', status: 'QUEUED', failureCode: null, documentNumber: 'INV-7', entityType: 'invoice' }), mail({ id: 's2', template: 'account_notice', recipient: 'gone@closed.example', status: 'SUPPRESSED', failureCode: 'SUPPRESSED' })]));
    wrap(<NoReplyMailPage />);
    expect(await screen.findByText('Payables@Customer.example')).toBeTruthy();
    expect(screen.getByText('buyer@shop.example')).toBeTruthy();
    expect(screen.getByText('Payment reminder (dunning)')).toBeTruthy();
    expect(screen.getByText('invoice INV-7')).toBeTruthy();
    // The reason is shown under the status unless it only repeats it.
    expect(within(screen.getByRole('table')).getByText('rejected')).toBeTruthy();
    expect(within(screen.getByRole('table')).getAllByText('blocked address')).toHaveLength(1);
    // Sent counts what the provider accepted: sent, delivered, bounced, complained.
    expect(within(screen.getByText('Sent').parentElement as HTMLElement).getByText('15')).toBeTruthy();
    expect(within(screen.getByText('Failed, bounced or complained').parentElement as HTMLElement).getByText('4')).toBeTruthy();
    expect(screen.getByText(/cleared 90 days after sending/)).toBeTruthy();
    expect(screen.getByText(/Document emails \(quotations, invoices and other documents\) are kept 400 days; all other mail 180 days/)).toBeTruthy();

    const first = list.mock.calls[0][0];
    expect(first.from).toMatch(/Z$/);
    expect(first.to).toMatch(/Z$/);

    await choose(screen.getByLabelText('Type'), 'security');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'security' })));
    await choose(screen.getByLabelText('Status'), 'SUPPRESSED');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'security', status: 'SUPPRESSED' })));
    fireEvent.click(screen.getAllByRole('button', { name: 'Acme Traders' })[0]);
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ companyId: CO })));
    expect(screen.getByText('Workspace: Acme Traders')).toBeTruthy();
  });

  it('searches by address or subject', async () => {
    const list = vi.spyOn(commsApi, 'noReplyMail').mockResolvedValue(page([]));
    wrap(<NoReplyMailPage />);
    expect(await screen.findByText('No emails match.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Address or subject/), { target: { value: ' ravi@example.com ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'ravi@example.com' })));
  });

  it('opens an email with sender, Reply-To, timeline and its text in a sandboxed frame', async () => {
    vi.spyOn(commsApi, 'noReplyMail').mockResolvedValue(page([mail()]));
    const open = vi.spyOn(commsApi, 'noReplyMailDetail').mockResolvedValue(detail());
    wrap(<NoReplyMailPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Open the email to Payables@Customer.example/ }));
    const dialog = await screen.findByRole('dialog');
    expect(open).toHaveBeenCalledWith('system', ID);
    expect(await within(dialog).findByText('<no-reply@softdigitconsulting.com>')).toBeTruthy();
    expect(within(dialog).getByText('owner@acme.example')).toBeTruthy();
    expect(within(dialog).getByText('Accepted by the mail provider')).toBeTruthy();
    expect(within(dialog).getByText('Not delivered: smtp; 550 5.1.1 user unknown')).toBeTruthy();
    const frame = within(dialog).getByTitle('Email text') as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('srcdoc')).toContain('INV-42 is overdue.');
    expect(frame.getAttribute('srcdoc')).toContain("default-src 'none'");
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Opening is an audit row: the detail is not fetched again by itself.
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('opens the email from a plain cell of its row, as its Open button does', async () => {
    vi.spyOn(commsApi, 'noReplyMail').mockResolvedValue(page([mail()]));
    const open = vi.spyOn(commsApi, 'noReplyMailDetail').mockResolvedValue(detail());
    wrap(<NoReplyMailPage />);
    fireEvent.click(await screen.findByText('Payment reminder: INV-42'));
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('owner@acme.example')).toBeTruthy();
    // Each open is an audit row.
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('system', ID);
  });

  it('says why there is no text for a code', async () => {
    vi.spyOn(commsApi, 'noReplyMail').mockResolvedValue(page([mail({ type: 'security', template: 'password_reset_otp', subject: 'Your code is ******' })]));
    vi.spyOn(commsApi, 'noReplyMailDetail').mockResolvedValue(
      detail({ type: 'security', template: 'password_reset_otp', body: null, bodyNote: { code: 'security', text: 'Codes, sign-in and reset links, security alerts and backups are never stored.' } }),
    );
    wrap(<NoReplyMailPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Open the email/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Codes, sign-in and reset links, security alerts and backups are never stored.')).toBeTruthy();
    expect(within(dialog).queryByTitle('Email text')).toBeNull();
  });

  it('shows the error with a retry when the list fails', async () => {
    const list = vi.spyOn(commsApi, 'noReplyMail').mockRejectedValue(new Error('Network down'));
    wrap(<NoReplyMailPage />);
    expect(await screen.findByText('Network down')).toBeTruthy();
    expect(screen.getAllByText('Not loaded')).toHaveLength(3);
    list.mockResolvedValue(page([mail()]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Payables@Customer.example')).toBeTruthy();
  });
});

describe('the frame document', () => {
  it('shows a removed link as plain text with a marker, never underlined', () => {
    const doc = mailFrameDocument('<p><span class="link-removed">Pay now</span></p>', []);
    expect(doc).toContain('.link-removed{color:inherit;text-decoration:none');
    expect(doc).toContain('content:" (link removed)"');
    expect(doc).not.toMatch(/\.link-removed\{[^}]*underline/);
  });

  it('allows images from data: and the given origins only, and nothing that runs or loads', () => {
    const doc = mailFrameDocument('<p>Hi</p>', ['https://app.softdigitconsulting.com', 'javascript:alert(1)', 'https://evil.example/path']);
    expect(doc).toContain("img-src data: https://app.softdigitconsulting.com;");
    expect(doc).not.toContain('evil.example');
    expect(doc).not.toContain('javascript:');
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain("form-action 'none'");
  });

  it('turns a picked day into the start of that day, or of the next', () => {
    expect(new Date(dayBoundary('2026-12-05', false) as string).getDate()).toBe(5);
    expect(new Date(dayBoundary('2026-12-05', true) as string).getDate()).toBe(6);
    expect(dayBoundary('', false)).toBeUndefined();
  });
});

describe('template names', () => {
  it('are left out when they only repeat the type', () => {
    expect(templateNote('notice', 'workspace_notice')).toBeNull();
    expect(templateNote('business', 'dunning')).toBe('Payment reminder (dunning)');
    expect(templateNote('account', null)).toBe('Not recorded');
  });
});

describe('People', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('lists each address with its sources, choices, blocks and recent mail, and filters by source', async () => {
    const list = vi.spyOn(commsApi, 'mailPeople').mockResolvedValue({
      items: [
        { email: 'Asha@Acme.example', name: 'Asha', sources: ['user'], workspaces: [{ id: CO, name: 'Acme Traders' }], workspaceCount: 3, tips: true, news: false, suppressed: { global: null, workspaces: 0 }, lastEmailAt: '2026-12-05T10:00:00Z', last30Days: 4 },
        { email: 'buyer@shop.example', name: 'Bright Retail', sources: ['customer'], workspaces: [{ id: CO, name: 'Acme Traders' }], workspaceCount: 1, tips: null, news: null, suppressed: { global: 'COMPLAINT', workspaces: 1 }, lastEmailAt: null, last30Days: 0 },
      ],
      nextCursor: 'next',
    });
    wrap(<PeoplePage />);
    expect(await screen.findByRole('link', { name: 'Asha@Acme.example' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Asha@Acme.example' }).getAttribute('href')).toBe('/communications/people/Asha%40Acme.example');
    const table = screen.getByRole('table');
    expect(within(table).getByText('User account')).toBeTruthy();
    expect(within(table).getByText('and 2 more')).toBeTruthy();
    expect(within(table).getByText('complaint')).toBeTruthy();
    expect(within(table).getByText('1 workspace')).toBeTruthy();
    await choose(screen.getByLabelText('Source'), 'customer');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'customer' })));
    // The pager waits for the refetch to finish before it moves on.
    await waitFor(() => expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'customer', cursor: 'next' })));
  });

  it('opens a person from a plain cell of their row, as their address link does', async () => {
    vi.spyOn(commsApi, 'mailPeople').mockResolvedValue({
      items: [{ email: 'buyer@shop.example', name: 'Bright Retail', sources: ['customer'], workspaces: [], workspaceCount: 0, tips: null, news: null, suppressed: { global: null, workspaces: 0 }, lastEmailAt: null, last30Days: 0 }],
      nextCursor: null,
    });
    wrap(<PeoplePage />);
    const href = (await screen.findByRole('link', { name: 'buyer@shop.example' })).getAttribute('href');
    fireEvent.click(screen.getByText('Bright Retail'));
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it("opens a person's history, and an email from it", async () => {
    const person: MailPerson = {
      email: 'buyer@shop.example',
      name: 'Bright Retail',
      sources: ['customer', 'suppressed'],
      user: null,
      billingContactFor: [],
      customerOf: [{ id: CO, name: 'Acme Traders' }],
      supplierOf: [],
      suppression: { global: null, workspaces: [{ companyId: CO, companyName: 'Acme Traders', reason: 'BOUNCE', detail: '550 user unknown', since: '2026-12-05T10:01:00Z' }] },
      history: { retentionDays: 400, logDays: { documents: 400, other: 180 }, byStatus: page([]).byStatus, items: [mail({ recipient: 'buyer@shop.example' })], nextCursor: null },
    };
    const load = vi.spyOn(commsApi, 'mailPerson').mockResolvedValue(person);
    vi.spyOn(commsApi, 'noReplyMailDetail').mockResolvedValue(detail());
    wrap(<PersonPage />, '/communications/people/buyer%40shop.example', '/communications/people/:email');
    expect(await screen.findByText('Customer of')).toBeTruthy();
    expect(load).toHaveBeenCalledWith('buyer@shop.example', undefined);
    expect(screen.getByText('550 user unknown')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Open the email/ }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});
