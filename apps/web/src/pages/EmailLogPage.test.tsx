import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { EmailLogPage, templateLabel } from './EmailLogPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
afterEach(cleanup);

function setup() {
  vi.mocked(api.get).mockResolvedValue({
    data: {
      data: {
        documents: [{ id: 'd1', entityType: 'INVOICE', entityId: 'i1', documentNumber: 'INV-00015', recipient: 'buyer@x.in', status: 'FAILED', trigger: 'MANUAL', attempts: 3, lastError: '550 mailbox unavailable', nextRetryAt: null, sentAt: null, createdAt: '2026-11-17T06:00:00Z' }],
        notifications: [{ id: 'n1', templateId: 'email-test', entityType: 'EMAIL_TEST', entityId: 'e', recipient: 'owner@x.in', sentAt: '2026-11-17T06:10:00Z', openCount: 0, clickCount: 0 }],
        failedCount: 1,
        limit: 100,
      },
    },
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><EmailLogPage /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('Email log', () => {
  it('shows failed document emails with their error, and the test email', async () => {
    setup();
    expect(await screen.findByText('550 mailbox unavailable')).toBeInTheDocument();
    expect(screen.getByTestId('email-failures')).toHaveTextContent('1 document email failed');
    expect(screen.getByText('Test email')).toBeInTheDocument();
  });

  it('filters by status and sends a test email', async () => {
    vi.mocked(api.post).mockResolvedValue({ data: { data: { to: 'owner@x.in', from: 'billing@x.in' } } });
    const user = setup();
    await screen.findByText('INV-00015');
    await user.selectOptions(screen.getByLabelText('Status'), 'FAILED');
    await user.click(screen.getByRole('button', { name: 'Show' }));
    expect(api.get).toHaveBeenLastCalledWith('/settings/email-log', { params: { status: 'FAILED' } });
    await user.click(screen.getByRole('button', { name: 'Send test email' }));
    expect(api.post).toHaveBeenCalledWith('/settings/email-log/test');
  });

  it('shows an email that bounced or was marked as spam, with the reason', async () => {
    const row = { entityType: 'SALES_QUOTATION', entityId: 'q1', trigger: 'MANUAL', attempts: 1, nextRetryAt: null, sentAt: '2027-02-06T06:00:00Z', createdAt: '2027-02-06T06:00:00Z' };
    vi.mocked(api.get).mockResolvedValue({
      data: {
        data: {
          documents: [
            { ...row, id: 'd2', documentNumber: 'SQ-00007', recipient: 'gone@x.in', status: 'BOUNCED', lastError: 'Not delivered: smtp; 550 5.1.1 user unknown' },
            { ...row, id: 'd3', documentNumber: 'SQ-00008', recipient: 'buyer@x.in', status: 'COMPLAINED', lastError: 'The recipient marked this email as spam.' },
          ],
          notifications: [],
          failedCount: 0,
          limit: 100,
        },
      },
    });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><EmailLogPage /></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText('Not delivered: smtp; 550 5.1.1 user unknown')).toBeInTheDocument();
    expect(screen.getAllByText('Not delivered').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Marked as spam').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('option', { name: 'Not delivered' })).toHaveValue('BOUNCED');
  });

  it('names templates readably', () => {
    expect(templateLabel('invoice-created')).toBe('Invoice created');
    expect(templateLabel('email-test')).toBe('Test email');
  });
});
