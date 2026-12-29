import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RfqDetailPage } from './RfqDetailPage';

const rfq = vi.hoisted(() => ({
  id: 'rfq-1', rfqNumber: 'RFQ-00001', title: 'Cleaning supplies', status: 'DRAFT', createdAt: '2026-11-02T00:00:00.000Z',
  items: [{ id: 'i-1', productId: 'p-1', quantity: '10', uom: 'PCS', product: { productCode: 'SOAP-1', productName: 'Soap' } }],
  suppliers: [{ id: 'rs-1', supplierId: 's-1', supplier: { id: 's-1', supplierName: 'Acme Supplies' } }],
}));
const quotes = vi.hoisted(() => [{
  id: 'q-1', rfqId: 'rfq-1', supplierId: 's-1', status: 'DRAFT', notes: null, supplier: { id: 's-1', supplierName: 'Acme Supplies' },
  items: [{ id: 'qi-1', quantity: '10', unitPrice: '42', uom: 'PCS', description: 'Soap bar' }],
}]);

vi.mock('@/hooks/use-rfqs', () => ({
  useRfq: () => ({ data: rfq, isLoading: false, isError: false }),
  useDeleteRfq: () => ({ mutate: vi.fn(), isPending: false }),
  rfqPortalAccessCode: () => null,
}));
vi.mock('@/hooks/use-quotations', () => ({
  useQuotations: () => ({ data: quotes }),
  useAcceptAutoLinkQuotation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-contracts', () => ({ useContracts: () => ({ data: [] }) }));
vi.mock('@/hooks/use-document-title-override', () => ({ useDocumentTitleOverride: () => {} }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/rfq/ManualSupplierResponseDialog', () => ({ ManualSupplierResponseDialog: () => null }));

describe('RfqDetailPage', () => {
  it('shows a supplier’s quoted lines when the quote’s row is clicked, and hides them on the next click', () => {
    render(
      <MemoryRouter initialEntries={['/rfqs/rfq-1']}>
        <Routes>
          <Route path="/rfqs/:id" element={<RfqDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    const toggle = screen.getByRole('button', { name: 'Show quoted lines from Acme Supplies' });
    const row = toggle.closest('tr') as HTMLTableRowElement;

    fireEvent.click(within(row).getByText('Acme Supplies'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(within(row).getByText('Acme Supplies'));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // The chevron still does its one job: a single toggle, not one of its own and one from the row.
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });
});
