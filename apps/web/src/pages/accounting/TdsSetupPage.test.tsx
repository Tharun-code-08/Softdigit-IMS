import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TdsSetupPage } from './TdsSetupPage';

const update = vi.fn();
const createCertificate = vi.fn();
const seed = vi.fn();
vi.mock('@/hooks/accounting/use-tds', () => ({
  useTdsOverview: () => ({
    isLoading: false,
    data: {
      sections: [
        { id: 's-c', code: '194C', name: 'Payment to contractors', rateIndividual: '1', rateOther: '2', rateNoPan: '20', singleThreshold: '30000', annualThreshold: '100000', onExcessOnly: false, accountId: null, account: null, isActive: true },
        { id: 's-q', code: '194Q', name: 'Purchase of goods', rateIndividual: '0.1', rateOther: '0.1', rateNoPan: '5', singleThreshold: null, annualThreshold: '5000000', onExcessOnly: true, accountId: null, account: null, isActive: true },
      ],
      certificates: [
        { id: 'c-1', supplierId: 'v-1', sectionId: 's-c', certificateNumber: 'LDC/26/001', rate: '0.5', limitAmount: '500000', usedAmount: '40000', validFrom: '2026-04-01T00:00:00.000Z', validTo: '2027-03-31T00:00:00.000Z', supplier: { id: 'v-1', supplierName: 'Ravi Builders' }, section: { id: 's-c', code: '194C' } },
      ],
    },
  }),
  useSeedTdsSections: () => ({ mutate: seed, isPending: false }),
  useUpdateTdsSection: () => ({ mutate: update, isPending: false }),
  useCreateTdsSection: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateTdsCertificate: () => ({ mutate: createCertificate, isPending: false }),
}));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [{ id: 'v-1', supplierName: 'Ravi Builders' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { role: 'OWNER', permissions: ['compliance:write', 'compliance:read'] } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <TdsSetupPage />
    </MemoryRouter>,
  );

describe('TdsSetupPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists the sections with their rates and thresholds, and the certificates with what is used', () => {
    renderPage();
    const sections = screen.getByTestId('tds-sections');
    expect(within(sections).getByText('194C')).toBeInTheDocument();
    expect(within(sections).getByText('(on the excess only)')).toBeInTheDocument();
    expect(within(sections).getAllByText('20%')).toHaveLength(1);
    expect(within(screen.getByTestId('tds-certificates')).getByText('40,000 of 5,00,000')).toBeInTheDocument();
  });

  it('saves a section with new rates and thresholds', () => {
    renderPage();
    fireEvent.click(within(screen.getByTestId('tds-sections')).getAllByRole('button', { name: 'Edit' })[0]);
    fireEvent.change(screen.getByLabelText('194C others rate'), { target: { value: '2.5' } });
    fireEvent.change(screen.getByLabelText('194C single-bill threshold'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 's-c', rateIndividual: 1, rateOther: 2.5, rateNoPan: 20, singleThreshold: null, annualThreshold: 100000, isActive: true }),
      expect.anything(),
    );
  });

  it('records a certificate for a supplier under a section', () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('Certificate supplier'), { target: { value: 'v-1' } });
    fireEvent.change(screen.getByLabelText('Certificate section'), { target: { value: 's-c' } });
    const box = screen.getByTestId('tds-certificates');
    const inputs = within(box).getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: 'LDC/26/002' } });
    fireEvent.change(inputs[1], { target: { value: '0.75' } });
    fireEvent.change(inputs[2], { target: { value: '200000' } });
    fireEvent.change(box.querySelectorAll('input[type="date"]')[0], { target: { value: '2026-04-01' } });
    fireEvent.change(box.querySelectorAll('input[type="date"]')[1], { target: { value: '2027-03-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record certificate' }));
    expect(createCertificate).toHaveBeenCalledWith(
      { supplierId: 'v-1', sectionId: 's-c', certificateNumber: 'LDC/26/002', rate: 0.75, limitAmount: 200000, validFrom: '2026-04-01', validTo: '2027-03-31' },
      expect.anything(),
    );
  });
});
