import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { WhatsAppBusinessOverview } from '@/hooks/use-whatsapp-business';
import { runEmbeddedSignup } from '@/lib/whatsapp-embedded-signup';
import { WhatsAppBusinessCard } from './WhatsAppBusinessCard';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/whatsapp-embedded-signup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/whatsapp-embedded-signup')>()),
  runEmbeddedSignup: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const BASE = '/settings/whatsapp-business';
const options = [
  { key: 'invoice', label: 'Sales invoices' },
  { key: 'payment', label: 'Payment receipts' },
  { key: 'sales-order', label: 'Sales orders' },
  { key: 'sales-quotation', label: 'Quotations' },
];
const overview: WhatsAppBusinessOverview = {
  available: true, planAllowed: true, requiredPlan: 'a paid plan', appId: '999', configId: '888',
  connection: null, defaultSender: null, sendingFrom: null, templates: [], documentKinds: [], documentOptions: options,
};
const connection = {
  id: 'acct-1', wabaId: '1000001', phoneNumberId: '2000002', displayPhone: '+91 98765 43210', verifiedName: 'Ram Stores',
  mode: 'COEXISTENCE' as const, lastError: null, connectedAt: '2027-02-20T00:00:00Z',
};

function show(data: WhatsAppBusinessOverview, canManage = true) {
  vi.mocked(api.get).mockResolvedValue({ data });
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WhatsAppBusinessCard canManage={canManage} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

describe('WhatsApp for customers card', () => {
  it('lets a workspace with no number of its own choose what the default sender sends', async () => {
    const shared = { verifiedName: 'SoftDigit', displayPhone: '+91 90255 60686' };
    show({ ...overview, defaultSender: shared, sendingFrom: { ...shared, own: false }, documentKinds: ['invoice'] });
    const note = await screen.findByTestId('whatsapp-default-sender');
    expect(note.textContent).toContain('SoftDigit (+91 90255 60686)');
    expect(screen.getByRole('switch', { name: 'Sales invoices' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Connect a new number/ })).toBeTruthy();
  });

  it('says so when Softdigit chose another account than the workspace’s own number', async () => {
    show({ ...overview, connection, sendingFrom: { verifiedName: 'SoftDigit', displayPhone: '+91 90255 60686', own: false } });
    const note = await screen.findByTestId('whatsapp-default-sender');
    expect(note.textContent).toContain('SoftdigitIMS chose it for your workspace');
  });

  it('shows no switches when there is no number to send from', async () => {
    show(overview);
    expect(await screen.findByRole('button', { name: /Connect a new number/ })).toBeTruthy();
    expect(screen.queryByTestId('whatsapp-default-sender')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('is hidden until the server is set up for it', async () => {
    show({ ...overview, available: false, appId: null, configId: null });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(BASE));
    expect(screen.queryByTestId('whatsapp-business')).toBeNull();
  });

  it('offers an upgrade on a plan without it', async () => {
    show({ ...overview, planAllowed: false });
    expect(await screen.findByText(/part of the Pro and Plus plans/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Use my WhatsApp Business app number/ })).toBeNull();
  });

  it('connects through Meta’s window and sends the result to the server', async () => {
    vi.mocked(runEmbeddedSignup).mockResolvedValue({ code: 'code-1', wabaId: '1000001', phoneNumberId: '2000002', mode: 'COEXISTENCE' });
    vi.mocked(api.post).mockResolvedValue({ data: connection });
    const user = show(overview);
    await user.click(await screen.findByRole('button', { name: /Use my WhatsApp Business app number/ }));
    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith(`${BASE}/connect`, { code: 'code-1', wabaId: '1000001', phoneNumberId: '2000002', mode: 'COEXISTENCE' }),
    );
    expect(runEmbeddedSignup).toHaveBeenCalledWith({ appId: '999', configId: '888', keepBusinessApp: true });
  });

  it('shows the connected number and saves document choices', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: { documentKinds: ['invoice', 'payment'] } });
    const user = show({ ...overview, connection, documentKinds: ['invoice'] });
    expect(await screen.findByText('Ram Stores')).toBeTruthy();
    expect(screen.getByText('+91 98765 43210')).toBeTruthy();
    await user.click(screen.getByRole('switch', { name: 'Payment receipts' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith(`${BASE}/documents`, { documentKinds: ['invoice', 'payment'] }));
  });

  it('says whether Meta approved each chosen document’s message', async () => {
    show({
      ...overview,
      connection,
      documentKinds: ['invoice', 'payment'],
      templates: [
        { kind: 'invoice', name: 'softdigit_invoice_v1', status: 'APPROVED', rejectedReason: null },
        { kind: 'payment', name: 'softdigit_payment_receipt_v1', status: 'PENDING', rejectedReason: null },
      ],
    });
    expect(await screen.findByText('Ready to send')).toBeTruthy();
    expect(screen.getByText('Waiting for Meta to approve the message')).toBeTruthy();
  });

  it('lets people without settings rights only look', async () => {
    show({ ...overview, connection, documentKinds: ['invoice'] }, false);
    expect(await screen.findByText('Ram Stores')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
    expect((screen.getByRole('switch', { name: 'Sales invoices' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
