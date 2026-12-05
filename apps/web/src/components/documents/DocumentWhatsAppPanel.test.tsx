import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { CustomerWhatsAppConsent } from '@/components/customers/CustomerWhatsAppConsent';
import { DocumentWhatsAppPanel } from './DocumentWhatsAppPanel';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));

function wrap(node: React.ReactNode) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
  return userEvent.setup();
}

const row = {
  id: 'out-1', recipient: '+919876543210', status: 'READ', trigger: 'AUTO', lastError: null,
  sentAt: '2026-12-05T10:00:00Z', deliveredAt: '2026-12-05T10:00:05Z', readAt: '2026-12-05T10:02:00Z', createdAt: '2026-12-05T10:00:00Z',
};

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'u1', permissions: ['shop:read', 'shop:write'] } as never });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DocumentWhatsAppPanel', () => {
  it('stays hidden when no number is connected and nothing was sent', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { available: false, history: [] } });
    wrap(<DocumentWhatsAppPanel kind="invoice" id="inv-1" />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/whatsapp-documents/invoice/inv-1'));
    expect(screen.queryByTestId('document-whatsapp')).toBeNull();
  });

  it('shows each send with how far it got, and why one failed', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: { available: true, history: [row, { ...row, id: 'out-0', status: 'FAILED', readAt: null, deliveredAt: null, lastError: 'Not on WhatsApp (131026)' }] },
    });
    wrap(<DocumentWhatsAppPanel kind="invoice" id="inv-1" />);
    expect(await screen.findByText('Read')).toBeTruthy();
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(screen.getByText('Not on WhatsApp (131026)')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Send again/ })).toBeTruthy();
  });

  it('sends the document on WhatsApp from its page', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { available: true, history: [] } });
    vi.mocked(api.post).mockResolvedValue({ data: { ...row, status: 'QUEUED', trigger: 'MANUAL' } });
    const user = wrap(<DocumentWhatsAppPanel kind="payment" id="pay-1" />);
    await user.click(await screen.findByRole('button', { name: /Send on WhatsApp/ }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/whatsapp-documents/payment/pay-1/send'));
  });

  it('only shows the history to people who cannot send', async () => {
    useAuthStore.setState({ user: { id: 'u2', permissions: ['shop:read'] } as never });
    vi.mocked(api.get).mockResolvedValue({ data: { available: true, history: [row] } });
    wrap(<DocumentWhatsAppPanel kind="invoice" id="inv-1" />);
    expect(await screen.findByText('Read')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('CustomerWhatsAppConsent', () => {
  it('lets the shop turn WhatsApp documents off for a customer', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { available: true, number: '+919876543210', state: 'PENDING', allowed: true, changedAt: null } });
    vi.mocked(api.put).mockResolvedValue({ data: { available: true, number: '+919876543210', state: 'OPTED_OUT', allowed: false, changedAt: '2026-12-05T10:00:00Z' } });
    const user = wrap(<CustomerWhatsAppConsent customerId="cust-1" />);
    expect(await screen.findByText('Invoices and receipts go to +919876543210.')).toBeTruthy();
    await user.click(screen.getByRole('switch', { name: 'Documents on WhatsApp' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/whatsapp-documents/customers/cust-1/consent', { allowed: false }));
    expect(await screen.findByText(/Turned off/)).toBeTruthy();
  });

  it('asks for a mobile number first', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { available: true, number: null, state: 'PENDING', allowed: true, changedAt: null } });
    wrap(<CustomerWhatsAppConsent customerId="cust-1" />);
    expect(await screen.findByText(/Add a mobile number/)).toBeTruthy();
    expect((screen.getByRole('switch') as HTMLButtonElement).disabled).toBe(true);
  });

  it('is hidden until the shop connects a number', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { available: false, number: '+919876543210', state: 'PENDING', allowed: true, changedAt: null } });
    wrap(<CustomerWhatsAppConsent customerId="cust-1" />);
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(screen.queryByTestId('customer-whatsapp-consent')).toBeNull();
  });
});
