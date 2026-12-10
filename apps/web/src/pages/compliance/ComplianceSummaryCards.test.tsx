import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { ComplianceSummaryCards, gstr1Totals } from './ComplianceSummaryCards';

vi.mock('@/api/client', () => ({ api: { get: vi.fn() } }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => modules.includes(key) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { role: 'ACCOUNTANT', permissions: ['compliance:report', 'compliance:read'] } }) }));
afterEach(cleanup);

let modules: string[] = [];
const amounts = (igst: string, cgst = '0', sgst = '0') => ({ taxable: '0', igst, cgst, sgst, cess: '0' });

function show(summary: unknown) {
  vi.mocked(api.get).mockImplementation(async (path: string) => {
    if (path === '/compliance/summary') return { data: { data: summary } };
    if (path.endsWith('/gstr1')) return { data: { data: { period: { from: '2026-11-01', to: '2026-11-17' }, summary: [{ section: 'B2B', documents: 4, taxable: '1000', igst: '180', cgst: '0', sgst: '0', cess: '0' }, { section: 'B2CS', documents: 6, taxable: '500', igst: '0', cgst: '45', sgst: '45', cess: '0' }] } } };
    return { data: { data: { period: { from: '2026-11-01', to: '2026-11-17' }, outward: { taxable: amounts('180', '45', '45'), zeroRated: amounts('30') }, itc: { net: amounts('100') } } } };
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ComplianceSummaryCards /></MemoryRouter></QueryClientProvider>);
}

describe('Compliance summary cards', () => {
  it('shows e-way bills in force, expiring and lapsed, with the ones to act on', async () => {
    modules = ['eway-bills'];
    show({
      ewayBills: { active: 7, expiringIn24h: 1, lapsed: 1, expiring: [{ id: 'e1', ewayBillNumber: '3310 1234 5678', toName: 'Asha Stores', vehicleNumber: 'KA01AB1234', validUpto: '2026-11-17T20:00:00Z' }], lapsedList: [{ id: 'e0', ewayBillNumber: '3310 0000 0001', toName: 'Grace Co', vehicleNumber: null, validUpto: '2026-11-16T20:00:00Z' }] },
      einvoices: null,
    });
    expect(await screen.findByTestId('eway-active')).toHaveTextContent('7');
    const list = screen.getByRole('list', { name: 'E-way bills to act on' });
    expect(within(list).getByText(/Asha Stores · KA01AB1234/)).toBeInTheDocument();
    expect(within(list).getByText(/validity ended/)).toBeInTheDocument();
    expect(screen.queryByTestId('gst-this-month')).toBeNull();
    expect(api.get).not.toHaveBeenCalledWith('/accounting/gst-reports/gstr1');
  });

  it("with GST & TDS on, books or not: this month's GSTR-1 and 3B, and e-invoices waiting", async () => {
    modules = ['compliance'];
    show({ ewayBills: null, einvoices: { pending: 2, failed: 1 }, parties: { missingGstin: 4 } });
    expect(await screen.findByTestId('gstr1-documents')).toHaveTextContent('10');
    // A party with no GSTIN is billed as B2C: counted here, with a link to fix them.
    expect(screen.getByTestId('parties-no-gstin')).toHaveTextContent('4');
    expect(screen.getByRole('link', { name: 'Party tax identity' })).toHaveAttribute('href', '/compliance/gst/party-tax');
    expect(screen.getByTestId('gstr1-tax')).toHaveTextContent('₹270');
    // 3.1(a) ₹270 and 3.1(b) ₹30: an export's IGST is output tax too.
    expect(screen.getByTestId('gstr3b-outward')).toHaveTextContent('₹300');
    expect(screen.getByTestId('gstr3b-itc')).toHaveTextContent('₹100');
    expect(screen.getByTestId('gst-net')).toHaveTextContent('Tax on sales less input credit: ₹200');
    expect(screen.getByTestId('einvoice-pending')).toHaveTextContent('2');
    expect(screen.getByRole('link', { name: 'E-invoicing' })).toHaveAttribute('href', '/compliance/gst/einvoicing');
  });

  it('leaves the GST returns out where only the books are on', async () => {
    modules = ['accounting', 'eway-bills'];
    show({ ewayBills: { active: 0, expiringIn24h: 0, lapsed: 0, expiring: [], lapsedList: [] }, einvoices: null });
    await screen.findByTestId('eway-active');
    expect(screen.queryByTestId('gst-this-month')).toBeNull();
    expect(screen.queryByTestId('party-tax-summary')).toBeNull();
    expect(api.get).not.toHaveBeenCalledWith('/accounting/gst-reports/gstr1');
  });

  it('adds up GSTR-1 sections', () => {
    expect(gstr1Totals({ period: { from: '', to: '' }, summary: [{ section: 'B2B', documents: 2, taxable: '100', igst: '18', cgst: '0', sgst: '0', cess: '1' }] })).toEqual({ documents: 2, taxable: 100, tax: 19 });
  });
});
