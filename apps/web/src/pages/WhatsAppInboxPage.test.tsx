import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { WhatsAppInboxPage, fieldLabel } from './WhatsAppInboxPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
afterEach(cleanup);
beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:doc');
  URL.revokeObjectURL = vi.fn();
});

const ID = '6d070a83-5f93-44a2-9cc5-4e1f78a31bdf';
const item = { id: ID, docType: 'PURCHASE_BILL', status: 'NEEDS_REVIEW', confidence: 0.72, summary: 'Stock IN: 10 x Brake oil. Bill SBT-118 Rs 1,416.00 from Sri Balaji Traders.', phoneNumber: '+91 •••••1111', sender: 'Ravi', senderKind: 'STAFF', error: null, createdAt: '2026-12-09T06:00:00Z', updatedAt: '2026-12-09T06:01:00Z' };
const detail = {
  ...item,
  mediaMime: 'image/jpeg',
  caption: null,
  extracted: { supplier: { name: 'Sri Balaji Traders', gstin: null, phone: null, address: null }, invoiceNumber: 'SBT-118', invoiceDate: '2026-12-01', lines: [{ name: 'Brake oil', quantity: 10, rate: 120, expiry: null }], subtotal: 1200, taxTotal: 216, roundOff: 0, grandTotal: 1416 },
  corrected: null,
  matches: {
    kind: 'PURCHASE_BILL',
    supplier: { id: 's1', score: 1, method: 'gstin', suggestions: [], createName: null },
    lines: [{ productId: null, score: 0.72, method: 'none', suggestions: [{ productId: 'p1', score: 0.72, label: 'Brake Oil 250 ml (BO-250)' }] }],
  },
  validation: [{ code: 'product_unmatched', severity: 'error', message: 'Line 1: pick the product for "Brake oil".', line: 1 }],
  appliedRefs: null,
  aiModel: 'claude-test',
  aiCostMicros: 5400,
  rejectedReason: null,
  supported: true,
  canApply: true,
  missingPermission: null,
  events: [{ id: 'e1', fromStatus: null, toStatus: 'RECEIVED', note: 'Received on WhatsApp', createdAt: '2026-12-09T06:00:00Z' }],
};

function setup(path = '/whatsapp-inbox') {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url === '/whatsapp-intake/documents') return { data: { data: { items: [item], counts: { NEEDS_REVIEW: 1, APPLIED: 4 }, serverTime: '2026-12-09T06:02:00Z' } } };
    if (url.endsWith('/media')) return { data: new Blob(['x'], { type: 'image/jpeg' }) };
    return { data: { data: detail } };
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}><WhatsAppInboxPage /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('WhatsApp Inbox', () => {
  it('lists documents to check, with counts', async () => {
    setup();
    expect(await screen.findByText(/Stock IN: 10 x Brake oil/)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /To check/ })).toHaveTextContent('1');
    expect(screen.getByRole('tab', { name: /Applied/ })).toHaveTextContent('4');
  });

  it('opens a document: the photo, what needs fixing, and the product to pick', async () => {
    const user = setup();
    await user.click(await screen.findByText(/Stock IN: 10 x Brake oil/));
    expect(await screen.findByTestId('intake-detail')).toBeInTheDocument();
    expect(await screen.findByAltText('Document sent on WhatsApp')).toHaveAttribute('src', 'blob:doc');
    expect(screen.getByTestId('intake-issues')).toHaveTextContent('pick the product for "Brake oil"');
    expect(screen.getByRole('combobox', { name: 'Product for line 1' })).toBeInTheDocument();
  });

  it('saves a product choice, then approves', async () => {
    vi.mocked(api.patch).mockResolvedValue({ data: { data: detail } });
    vi.mocked(api.post).mockResolvedValue({ data: { data: { ...detail, status: 'APPLYING' } } });
    const user = setup(`/whatsapp-inbox?doc=${ID}`);
    const select = await screen.findByRole('combobox', { name: 'Product for line 1' });
    await user.selectOptions(select, 'p1');
    await user.click(screen.getByRole('button', { name: 'Save and check' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(`/whatsapp-intake/documents/${ID}`, { manual: { lineProducts: ['p1'] } }));
    await user.click(screen.getByRole('button', { name: /Approve and apply/ }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/whatsapp-intake/documents/${ID}/approve`));
  });

  it('sends edited values for checking, and rejects with a reason', async () => {
    vi.mocked(api.patch).mockResolvedValue({ data: { data: detail } });
    vi.mocked(api.post).mockResolvedValue({ data: { data: { ...detail, status: 'REJECTED' } } });
    const user = setup(`/whatsapp-inbox?doc=${ID}`);
    const invoice = await screen.findByRole('textbox', { name: 'Invoice number' });
    await user.clear(invoice);
    await user.type(invoice, 'SBT-119');
    await user.click(screen.getByRole('button', { name: 'Save and check' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(`/whatsapp-intake/documents/${ID}`, { data: expect.objectContaining({ invoiceNumber: 'SBT-119', subtotal: '1200', lines: [expect.objectContaining({ expiry: null })] }) }));
    await user.type(screen.getByRole('textbox', { name: 'Reason for rejecting' }), 'Duplicate photo');
    await user.click(screen.getByRole('button', { name: /Reject/ }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/whatsapp-intake/documents/${ID}/reject`, { reason: 'Duplicate photo' }));
  });

  it('labels fields in plain words', () => {
    expect(fieldLabel('invoiceNumber')).toBe('Invoice number');
    expect(fieldLabel('gstin')).toBe('GSTIN');
  });
});
