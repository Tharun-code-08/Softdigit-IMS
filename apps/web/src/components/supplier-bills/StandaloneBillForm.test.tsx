import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { estimateBillTotals } from '@/hooks/use-supplier-bills';
import { StandaloneBillForm } from './StandaloneBillForm';

const mutate = vi.fn();
vi.mock('@/hooks/use-supplier-bills', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/use-supplier-bills')>()),
  useBillAccounts: () => ({ data: [{ id: 'rent', code: '5202', name: 'Office Rent', rootType: 'EXPENSE' }] }),
  useCreateStandaloneSupplierBill: () => ({ mutate, isPending: false }),
}));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [{ id: 'v-1', supplierName: 'City Power' }] }) }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [] }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('estimateBillTotals', () => {
  it('adds GST per line in paise', () => {
    expect(estimateBillTotals([{ quantity: 1, unitCost: 10000, gstRate: 18 }, { quantity: 3, unitCost: 33.33, gstRate: 5 }])).toEqual({ taxable: 10099.99, gst: 1805, total: 11904.99 });
  });
});

describe('StandaloneBillForm', () => {
  beforeEach(() => vi.clearAllMocks());

  it('needs a supplier and an account per line, then sends the lines with GST', () => {
    render(<StandaloneBillForm defaultShopId="s-1" />);
    const create = screen.getByRole('button', { name: 'Create bill' });
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'v-1' } });
    fireEvent.change(screen.getByLabelText('Line 1 description'), { target: { value: 'Electricity, October' } });
    fireEvent.change(screen.getByLabelText('Line 1 price'), { target: { value: '4200' } });
    expect(screen.getByText('Choose the account each line is charged to')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Line 1 account'), { target: { value: 'rent' } });
    fireEvent.change(screen.getByLabelText("Supplier's invoice no."), { target: { value: 'CP/77' } });
    expect(screen.getByTestId('standalone-bill-totals')).toHaveTextContent('Total (estimate) 4,956.00');
    fireEvent.click(create);
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        supplierId: 'v-1',
        shopId: 's-1',
        supplierInvoiceNumber: 'CP/77',
        items: [{ description: 'Electricity, October', accountId: 'rent', quantity: 1, unitCost: 4200, gstRate: 18, hsnCode: undefined }],
      }),
      expect.anything(),
    );
  });
});
