import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { PaymentDetailPage } from './PaymentDetailPage';
import { SupplierBillDetailPage, billOpenAmount } from './SupplierBillDetailPage';
import { SupplierPaymentDetailPage } from './SupplierPaymentDetailPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/components/shared/DocumentDetailActions', () => ({ DocumentDetailActions: () => <button type="button">Download PDF</button> }));
vi.mock('@/components/comments/CommentsPanel', () => ({
  CommentsPanel: ({ kind, recordId }: { kind: string; recordId: string }) => <div data-testid="comments-panel">{kind}:{recordId}</div>,
}));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => modules.includes(key), useCustomModuleLabel: () => () => undefined }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { role: 'ACCOUNTANT', permissions: ['accounting:read'] } }) }));
afterEach(cleanup);

let modules: string[] = [];

const bill = {
  id: 'b1', billNumber: 'BILL-9', billDate: '2026-11-02', dueDate: '2026-12-02', status: 'PARTIALLY_PAID', shopId: 's1', supplierId: 'sup1',
  totalValue: '1180', paidValue: '500', debitedValue: '0', tdsAmount: '20', taxableValue: '1000', totalCgst: '90', totalSgst: '90', totalIgst: '0', totalCess: '0',
  supplierInvoiceNumber: 'SI-77', supplierInvoiceDate: '2026-11-01', reverseCharge: false, currency: null,
  supplier: { id: 'sup1', supplierName: 'Kaveri Mills' }, purchaseOrder: { id: 'po1', poNumber: 'PO-4' }, goodsReceipt: { id: 'gr1', grNumber: 'GR-6' },
  items: [{ id: 'l1', lineNo: 1, description: null, quantity: '10', unitCost: '100', gstRate: '18', taxableValue: '1000', product: { description: 'Wheat 50kg' }, account: null }],
  payments: [{ id: 'sp1', paymentNumber: 'SPAY-2', paymentDate: '2026-11-05', amount: '500', method: 'NEFT' }],
};
// An import of goods (slice 9.4): its bills of entry, a void one left out.
const importBill = {
  ...bill, id: 'b2', billNumber: 'BILL-10', isImport: true, currency: 'USD', totalCgst: '0', totalSgst: '0',
  billsOfEntry: [
    { id: 'boe1', number: '4567890', date: '2026-11-18', portCode: 'INMAA1', customsDuty: '27500', igst: '13875', cess: '0', totalAmount: '41375', status: 'POSTED' },
    { id: 'boe0', number: '4567889', date: '2026-11-17', portCode: 'INMAA1', customsDuty: '1', igst: '1', cess: '0', totalAmount: '2', status: 'VOID' },
  ],
};
const receipt = {
  id: 'r1', receiptNumber: 'RCPT-3', receiptDate: '2026-11-12', amount: '300', method: 'UPI', reference: 'UTR123', remarks: null, invoiceId: 'i1', reversedAt: null,
  invoice: { id: 'i1', invoiceNumber: 'INV-00015', customer: { id: 'c1', customerName: 'Asha Stores' } }, shop: { id: 's1', shopName: 'Main' },
};
const supplierPayment = {
  id: 'sp1', paymentNumber: 'SPAY-2', paymentDate: '2026-11-05', amount: '500', method: 'NEFT', reference: null, remarks: null, supplierBillId: 'b1', shopId: 's1',
  reversedAt: '2026-11-06', reversalReason: 'Bounced', supplierBill: { id: 'b1', billNumber: 'BILL-9', supplier: { id: 'sup1', supplierName: 'Kaveri Mills' } },
};

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

function show(path: string, route: string, element: React.ReactNode) {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url === '/supplier-bills/b1') return { data: { data: bill } };
    if (url === '/supplier-bills/b2') return { data: { data: importBill } };
    if (url === '/payments/r1') return { data: { data: receipt } };
    if (url === '/supplier-payments/sp1') return { data: { data: supplierPayment } };
    if (url === '/accounting/vouchers') return { data: { data: { live: null, vouchers: [] } } };
    return { data: { data: { history: [], summary: null } } };
  });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={element} /><Route path="*" element={<Where />} /></Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

describe('Supplier bill page', () => {
  it('shows what is still owed, links its order, receipt and payments, and asks for its ledger', async () => {
    modules = ['supplier-bills', 'accounting'];
    const user = show('/supplier-bills/b1', '/supplier-bills/:id', <SupplierBillDetailPage />);
    expect(await screen.findByRole('heading', { name: 'BILL-9' })).toBeInTheDocument();
    expect(screen.getByTestId('bill-open')).toHaveTextContent('660.00');
    expect(screen.getByRole('link', { name: 'Kaveri Mills' })).toHaveAttribute('href', '/suppliers?record=sup1');
    expect(screen.getByRole('link', { name: 'PO-4' })).toHaveAttribute('href', '/purchase-orders?record=po1');
    expect(screen.getByRole('link', { name: 'GR-6' })).toHaveAttribute('href', '/goods-receipts?record=gr1');
    expect(screen.getByText('Wheat 50kg')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Details', 'Ledger', 'Payments', 'Emails']);
    await user.click(screen.getByRole('tab', { name: 'Payments' }));
    expect(within(screen.getByTestId('bill-payments')).getByRole('link', { name: 'SPAY-2' })).toHaveAttribute('href', '/supplier-payments/sp1');
    await user.click(screen.getByRole('tab', { name: 'Ledger' }));
    expect(api.get).toHaveBeenCalledWith('/accounting/vouchers', { params: { sourceType: 'SUPPLIER_BILL', sourceId: 'b1' } });
  });

  it('has the comments and files of this bill among its details, and not on the other tabs', async () => {
    modules = ['supplier-bills'];
    const user = show('/supplier-bills/b1', '/supplier-bills/:id', <SupplierBillDetailPage />);
    expect(await screen.findByTestId('comments-panel')).toHaveTextContent('supplier-bills:b1');
    await user.click(screen.getByRole('tab', { name: 'Payments' }));
    expect(screen.queryByTestId('comments-panel')).toBeNull();
  });

  it('opens a payment from anywhere on its row', async () => {
    modules = ['supplier-bills'];
    const user = show('/supplier-bills/b1', '/supplier-bills/:id', <SupplierBillDetailPage />);
    await screen.findByRole('heading', { name: 'BILL-9' });
    await user.click(screen.getByRole('tab', { name: 'Payments' }));
    await user.click(within(screen.getByTestId('bill-payments')).getByText('NEFT'));
    expect(screen.getByTestId('where')).toHaveTextContent('/supplier-payments/sp1');
  });

  it('opens a bill of entry from anywhere on its row, only with Compliance', async () => {
    modules = ['supplier-bills'];
    const without = show('/supplier-bills/b2', '/supplier-bills/:id', <SupplierBillDetailPage />);
    const plain = (await screen.findByText(/4567890/)).closest('li')!;
    expect(plain).not.toHaveAttribute('tabindex');
    await without.click(within(plain).getByText(/^Duty/));
    expect(screen.queryByTestId('where')).not.toBeInTheDocument();
    cleanup();

    modules = ['supplier-bills', 'compliance'];
    const user = show('/supplier-bills/b2', '/supplier-bills/:id', <SupplierBillDetailPage />);
    await user.click(await screen.findByText(/^Duty/));
    expect(screen.getByTestId('where')).toHaveTextContent('/compliance/gst/bills-of-entry?record=boe1');
  });

  it('never shows a negative open amount', () => {
    expect(billOpenAmount({ totalValue: '1000', tdsAmount: '10', paidValue: '990', debitedValue: '50' })).toBe(0);
  });
});

describe('Payment pages', () => {
  it('shows a receipt with its invoice and customer', async () => {
    modules = ['payments'];
    show('/payments/r1', '/payments/:id', <PaymentDetailPage />);
    expect(await screen.findByRole('heading', { name: 'RCPT-3' })).toBeInTheDocument();
    expect(screen.getByTestId('payment-amount')).toHaveTextContent('300.00');
    expect(screen.getByRole('link', { name: 'INV-00015' })).toHaveAttribute('href', '/invoices/i1');
    expect(screen.getByRole('link', { name: 'Asha Stores' })).toHaveAttribute('href', '/customers?record=c1');
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Details', 'Messages']);
  });

  it('shows a reversed supplier payment with its bill', async () => {
    modules = ['supplier-payments'];
    show('/supplier-payments/sp1', '/supplier-payments/:id', <SupplierPaymentDetailPage />);
    expect(await screen.findByRole('heading', { name: 'SPAY-2' })).toBeInTheDocument();
    expect(screen.getByText('Reversed')).toBeInTheDocument();
    expect(screen.getByText('Bounced')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'BILL-9' })).toHaveAttribute('href', '/supplier-bills/b1');
  });
});

describe('Supplier bill page for an import (slice 9.4)', () => {
  it('shows an import of goods with its bills of entry and a link to record one', async () => {
    modules = ['supplier-bills', 'compliance'];
    show('/supplier-bills/b2', '/supplier-bills/:id', <SupplierBillDetailPage />);
    const card = await screen.findByTestId('bill-bills-of-entry');
    expect(screen.getByText('Import')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Record a bill of entry' })).toHaveAttribute('href', '/compliance/gst/bills-of-entry?bill=b2');
    expect(within(card).getByRole('link', { name: /4567890/ })).toHaveAttribute('href', '/compliance/gst/bills-of-entry?record=boe1');
    expect(card).not.toHaveTextContent('4567889');
  });

  it('lists the bills of entry without links for someone who cannot use GST & TDS', async () => {
    // The books alone do not open a Compliance page.
    modules = ['supplier-bills', 'accounting'];
    show('/supplier-bills/b2', '/supplier-bills/:id', <SupplierBillDetailPage />);
    const card = await screen.findByTestId('bill-bills-of-entry');
    expect(card).toHaveTextContent('4567890');
    expect(within(card).queryByRole('link')).toBeNull();
  });

  it('shows no bills of entry on a bill that is not an import', async () => {
    show('/supplier-bills/b1', '/supplier-bills/:id', <SupplierBillDetailPage />);
    await screen.findByText('BILL-9');
    expect(screen.queryByTestId('bill-bills-of-entry')).toBeNull();
  });
});
