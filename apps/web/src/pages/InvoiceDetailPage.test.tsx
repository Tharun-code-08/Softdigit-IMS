import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { visibleTabs } from '@/components/documents/DocumentDetailLayout';
import { eventLabel } from '@/components/documents/DocumentLedgerTab';
import { InvoiceDetailPage, openAmount } from './InvoiceDetailPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), patch: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/components/shared/DocumentDetailActions', () => ({ DocumentDetailActions: () => <button type="button">Download PDF</button> }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => modules.includes(key), useCustomModuleLabel: () => () => undefined }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { role: 'ACCOUNTANT', permissions } }) }));
afterEach(cleanup);

let modules: string[] = [];
let permissions: string[] = ['accounting:read'];

const invoice = {
  id: 'i1', invoiceNumber: 'INV-00015', invoiceDate: '2026-11-10', dueDate: '2026-11-20', status: 'PARTIALLY_PAID', kind: 'INVOICE',
  totalValue: '1000', paidValue: '300', creditedValue: '100', customerId: 'c1', customer: { id: 'c1', customerName: 'Asha Stores' },
  salesOrder: { id: 's1', soNumber: 'SO-7' }, againstInvoice: null, einvoice: null,
  items: [{ id: 'l1', lineNo: 1, description: 'Rice 25kg', quantity: '2', unitPrice: '500', taxableValue: '1000', lineValue: '1000' }],
  payments: [{ id: 'p1', receiptNumber: 'RCPT-3', receiptDate: '2026-11-12', amount: '300', method: 'UPI' }],
  creditNotes: [{ id: 'cn1', creditNumber: 'CN-2', creditDate: '2026-11-13', amount: '100', appliedAmt: '100', status: 'APPLIED' }],
  ewayBills: [{ id: 'e1', ewayBillNumber: '3310 1234', status: 'GENERATED', validUpto: '2026-11-18T00:00:00Z' }],
  debitNotes: [],
};

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

function show(doc: object = invoice) {
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path === '/invoices/i1') return { data: { data: doc } };
    if (path === '/accounting/vouchers') return { data: { data: { live: { id: 'v1', voucherType: 'SALES', sourceEvent: 'POST', reference: 'INV-00015', postingDate: '2026-11-10', description: null, reversesVoucherId: null, reversedByVoucherId: null, lines: [{ account: { id: 'a1', code: '1300', name: 'Debtors' }, shop: 'Main', party: 'Asha Stores', debit: '1000', credit: '0' }, { account: { id: 'a2', code: '4100', name: 'Sales' }, shop: 'Main', party: null, debit: '0', credit: '1000' }] }, vouchers: [] } } };
    return { data: { data: { history: [], summary: null } } };
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/invoices/i1']}><Routes><Route path="/invoices/:id" element={<InvoiceDetailPage />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('Invoice page', () => {
  it('shows the details, what is still owed and links to related documents', async () => {
    modules = ['invoices'];
    show();
    expect(await screen.findByRole('heading', { name: 'INV-00015' })).toBeInTheDocument();
    expect(screen.getByTestId('invoice-open')).toHaveTextContent('600.00');
    expect(screen.getByRole('link', { name: 'Asha Stores' })).toHaveAttribute('href', '/customers?record=c1');
    expect(screen.getByRole('link', { name: 'SO-7' })).toHaveAttribute('href', '/sales/s1');
    expect(within(screen.getByRole('list', { name: 'Credit notes' })).getByRole('link', { name: 'CN-2' })).toHaveAttribute('href', '/credit-notes/cn1');
    expect(within(screen.getByRole('list', { name: 'E-way bills' })).getByRole('link', { name: '3310 1234' })).toBeInTheDocument();
    // Without Accounting there is no Ledger tab.
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Details', 'Payments', 'Messages']);
  });

  it('lists receipts, and with Accounting shows the ledger postings', async () => {
    modules = ['invoices', 'accounting'];
    const user = show();
    await screen.findByRole('heading', { name: 'INV-00015' });
    await user.click(screen.getByRole('tab', { name: 'Payments' }));
    expect(within(screen.getByTestId('invoice-payments')).getByRole('link', { name: 'RCPT-3' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Ledger' }));
    const lines = await screen.findByTestId('ledger-lines');
    expect(within(lines).getByRole('link', { name: /Debtors/ })).toHaveAttribute('href', '/accounting/reports/general-ledger?accountId=a1');
    expect(api.get).toHaveBeenCalledWith('/accounting/vouchers', { params: { sourceType: 'INVOICE', sourceId: 'i1' } });
  });

  it('marks a receipt that was reversed', async () => {
    modules = ['invoices'];
    const [standing] = invoice.payments;
    const user = show({ ...invoice, payments: [standing, { ...standing, id: 'p2', receiptNumber: 'RCPT-4', reversedAt: '2026-11-14T06:00:00Z' }] });
    await screen.findByRole('heading', { name: 'INV-00015' });
    await user.click(screen.getByRole('tab', { name: 'Payments' }));
    const row = (number: string) => within(screen.getByRole('link', { name: number }).closest('tr')!);
    expect(row('RCPT-4').getByText('Reversed')).toBeInTheDocument();
    expect(row('RCPT-3').queryByText('Reversed')).toBeNull();
  });

  it('opens a receipt from anywhere on its row', async () => {
    modules = ['invoices'];
    const user = show();
    await screen.findByRole('heading', { name: 'INV-00015' });
    await user.click(screen.getByRole('tab', { name: 'Payments' }));
    await user.click(within(screen.getByTestId('invoice-payments')).getByText('UPI'));
    expect(screen.getByTestId('where')).toHaveTextContent('/payments/p1');
  });

  it('works out the open amount, the tabs and voucher events', () => {
    expect(openAmount({ totalValue: '1000', paidValue: '700', creditedValue: '400' })).toBe(0);
    expect(visibleTabs({ ledger: { sourceType: 'X', sourceId: 'y' } }, false)).toEqual(['details']);
    expect(visibleTabs({ ledger: { sourceType: 'X', sourceId: 'y' }, payments: 'p' }, true)).toEqual(['details', 'ledger', 'payments']);
    expect(eventLabel({ sourceEvent: 'POST', reversesVoucherId: null })).toBe('Posted');
    expect(eventLabel({ sourceEvent: 'VOID', reversesVoucherId: 'v1' })).toBe('Reversal');
    expect(eventLabel({ sourceEvent: 'REPOST_1', reversesVoucherId: null })).toBe('Reposted');
  });

  it("shows an export's treatment, country and LUT, and adds its port and shipping bill (slice 9.3)", async () => {
    modules = ['invoices'];
    permissions = ['accounting:read', 'billing:write'];
    vi.mocked(api.patch).mockResolvedValue({ data: { data: {} } });
    const user = show({
      ...invoice,
      placeOfSupply: '96',
      invoiceType: 'EXPORT_UNDER_LUT',
      exportCountry: 'AE',
      exportPortCode: null,
      shippingBillNumber: null,
      shippingBillDate: null,
      lut: { id: 'lut-1', referenceNumber: 'AD290426000123X', financialYear: '2026-27' },
    });
    await screen.findByRole('heading', { name: 'INV-00015' });
    expect(screen.getAllByText('Export under LUT').length).toBeGreaterThan(0);
    expect(screen.getByText('Other countries (96)')).toBeInTheDocument();
    expect(screen.getByText('AD290426000123X (2026-27)')).toBeInTheDocument();
    const card = screen.getByTestId('invoice-export');
    expect(within(card).getByText('United Arab Emirates (AE)')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Add port and shipping bill' }));
    await user.type(within(card).getByLabelText('Port code'), 'inmaa1');
    await user.type(within(card).getByLabelText('Shipping bill number'), '12a34567');
    await user.type(within(card).getByLabelText('Shipping bill date'), '2026-11-12');
    await user.click(within(card).getByRole('button', { name: 'Save' }));
    expect(api.patch).toHaveBeenCalledWith('/invoices/i1/export-details', { exportPortCode: 'INMAA1', shippingBillNumber: '1234567', shippingBillDate: '2026-11-12' });
    permissions = ['accounting:read'];
  });
});
