import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { changeField } from '@/test/choose';
import type { TdsReport } from '@/hooks/compliance/use-tds';
import { TdsReportPage } from './TdsReportPage';

const report: TdsReport = {
  period: { from: '2026-04-01', to: '2026-11-15' },
  rows: [
    { date: '2026-11-10', documentType: 'ADVANCE', documentId: 'pe-1', documentNumber: 'PE-1', reference: 'UTR123', supplierId: 'v-1', supplierName: 'Ravi Builders', pan: 'AABCT1332L', panKind: 'OTHER', sectionId: 's-c', sectionCode: '194C', amount: '60000.00', taxedOnAdvance: '0.00', taxable: '60000.00', rate: '2', tds: '1200.00', certificateNumber: null },
    { date: '2026-11-12', documentType: 'BILL', documentId: 'b-1', documentNumber: 'SBILL-1', reference: 'RB/77', supplierId: 'v-1', supplierName: 'Ravi Builders', pan: 'AABCT1332L', panKind: 'OTHER', sectionId: 's-c', sectionCode: '194C', amount: '40000.00', taxedOnAdvance: '40000.00', taxable: '0.00', rate: '2', tds: '0.00', certificateNumber: null },
    { date: '2026-11-13', documentType: 'BILL', documentId: 'b-2', documentNumber: 'SBILL-2', reference: null, supplierId: 'v-2', supplierName: 'Mason', pan: null, panKind: 'NO_PAN', sectionId: 's-c', sectionCode: '194C', amount: '35000.00', taxedOnAdvance: '0.00', taxable: '35000.00', rate: '20', tds: '7000.00', certificateNumber: null },
  ],
  sections: [
    {
      sectionId: 's-c',
      sectionCode: '194C',
      sectionName: 'Payment to contractors',
      documents: 3,
      taxable: '95000.00',
      tds: '8200.00',
      suppliers: [
        { supplierId: 'v-2', supplierName: 'Mason', pan: null, panKind: 'NO_PAN', documents: 1, taxable: '35000.00', tds: '7000.00' },
        { supplierId: 'v-1', supplierName: 'Ravi Builders', pan: 'AABCT1332L', panKind: 'OTHER', documents: 2, taxable: '60000.00', tds: '1200.00' },
      ],
    },
  ],
  totals: { documents: 3, taxable: '95000.00', tds: '8200.00' },
  payable: { accounts: [{ id: 'a-1', code: '2310', name: 'TDS Payable' }], opening: '0.00', credited: '8200.00', debited: '1200.00', closing: '7000.00' },
};

const reportArgs = vi.fn();
const download = vi.fn((_filters: unknown) => Promise.resolve());
function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

vi.mock('@/hooks/compliance/use-tds', () => ({
  useTdsReport: (filters: unknown) => {
    reportArgs(filters);
    return { data: report, isLoading: false, isError: false };
  },
  useTdsOverview: () => ({ data: { sections: [{ id: 's-c', code: '194C', name: 'Payment to contractors', isActive: true }], certificates: [] } }),
  downloadTdsReportCsv: (filters: unknown) => download(filters),
}));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [{ id: 'v-1', supplierName: 'Ravi Builders' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <TdsReportPage />
    </MemoryRouter>,
  );

describe('TdsReportPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows TDS Payable, the totals per section and supplier, and each bill and advance', () => {
    renderPage();
    const payable = screen.getByTestId('tds-payable');
    expect(within(payable).getByText('Still to pay over')).toBeInTheDocument();
    expect(within(payable).getByText('7,000.00')).toBeInTheDocument();

    const sections = screen.getByTestId('tds-report-sections');
    expect(within(sections).getByText('194C · Payment to contractors')).toBeInTheDocument();
    expect(within(sections).getByText('(No PAN)')).toBeInTheDocument();
    expect(within(sections).getAllByText('8,200.00')).toHaveLength(2);

    const rows = screen.getByTestId('tds-report-rows');
    expect(within(rows).getByRole('link', { name: /PE-1/ })).toHaveAttribute('href', '/accounting/payment-entries/pe-1');
    expect(within(rows).getByText('· RB/77')).toBeInTheDocument();
    expect(within(rows).getByText('20%')).toBeInTheDocument();
  });

  it('filters by section and supplier, and downloads the same as CSV', () => {
    renderPage();
    changeField(screen.getByLabelText('Section'), { target: { value: 's-c' } });
    changeField(screen.getByLabelText('Supplier'), { target: { value: 'v-1' } });
    expect(reportArgs).toHaveBeenLastCalledWith({ from: '', to: '', sectionId: 's-c', supplierId: 'v-1' });
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(download).toHaveBeenCalledWith({ from: '', to: '', sectionId: 's-c', supplierId: 'v-1' });
  });

  it('opens an advance when its row is clicked, and nothing for a bill', () => {
    render(
      <MemoryRouter>
        <TdsReportPage />
        <Where />
      </MemoryRouter>,
    );
    const rows = within(screen.getByTestId('tds-report-rows'));
    fireEvent.click(rows.getByText('Mason'));
    expect(screen.getByTestId('where').textContent).toBe('/');
    fireEvent.click(rows.getByText('60,000.00', { selector: 'td:nth-child(5)' }));
    expect(screen.getByTestId('where').textContent).toBe('/accounting/payment-entries/pe-1');
  });
});
