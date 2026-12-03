import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { estimateBillTotals } from '@/hooks/use-supplier-bills';
import { StandaloneBillForm } from './StandaloneBillForm';

const mutate = vi.fn();
// Accounting dimensions (10.1b): one Project with two values in use and one not.
vi.mock('@/hooks/accounting/use-dimensions', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDocumentDimensions: () => ({
    data: [
      {
        id: 'd-proj',
        name: 'Project',
        requiredOnPnl: true,
        isActive: true,
        sortOrder: 0,
        values: [
          { id: 'p1', dimensionId: 'd-proj', code: 'P-1', name: 'Fit-out', isActive: true },
          { id: 'p2', dimensionId: 'd-proj', code: 'P-2', name: 'Launch', isActive: true },
          { id: 'p0', dimensionId: 'd-proj', code: 'P-0', name: 'Old', isActive: false },
        ],
      },
    ],
  }),
}));
vi.mock('@/hooks/use-supplier-bills', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/use-supplier-bills')>()),
  useBillAccounts: () => ({ data: [{ id: 'rent', code: '5202', name: 'Office Rent', rootType: 'EXPENSE' }] }),
  useCreateStandaloneSupplierBill: () => ({ mutate, isPending: false }),
}));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [{ id: 'v-1', supplierName: 'City Power' }] }) }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [] }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The currency picker needs the books' currencies; here a plain select and rate box stand in for it.
vi.mock('@/components/fx/ForeignCurrencyFields', () => ({
  BillCurrencyFields: ({ currency, rate, onChange }: { currency: string; rate: string; onChange: (next: { currency: string; rate: string }) => void }) => (
    <>
      <select aria-label="Bill currency" value={currency || 'INR'} onChange={(e) => onChange({ currency: e.target.value === 'INR' ? '' : e.target.value, rate: '' })}>
        <option value="INR">INR</option>
        <option value="USD">USD</option>
      </select>
      <input aria-label="Bill exchange rate" value={rate} onChange={(e) => onChange({ currency, rate: e.target.value })} />
    </>
  ),
}));

describe('estimateBillTotals', () => {
  it('adds GST per line in paise', () => {
    expect(estimateBillTotals([{ quantity: 1, unitCost: 10000, gstRate: 18 }, { quantity: 3, unitCost: 33.33, gstRate: 5 }])).toEqual({ taxable: 10099.99, gst: 1805, total: 11904.99, payable: 11904.99 });
  });

  it('owes the supplier the value before GST under reverse charge', () => {
    expect(estimateBillTotals([{ quantity: 1, unitCost: 10000, gstRate: 18 }], { reverseCharge: true })).toEqual({ taxable: 10000, gst: 1800, total: 11800, payable: 10000 });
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
    expect(mutate.mock.calls[0][0]).not.toHaveProperty('reverseCharge');
  });

  it("sends the bill's project and a line's own, and offers no value that is out of use (slice 10.1b)", () => {
    render(<StandaloneBillForm defaultShopId="s-1" />);
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'v-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    for (const [i, price] of [[1, '400'], [2, '600']] as const) {
      fireEvent.change(screen.getByLabelText(`Line ${i} description`), { target: { value: `Rent ${i}` } });
      fireEvent.change(screen.getByLabelText(`Line ${i} price`), { target: { value: price } });
      fireEvent.change(screen.getByLabelText(`Line ${i} account`), { target: { value: 'rent' } });
    }
    const project = screen.getByLabelText('Project') as HTMLSelectElement;
    expect([...project.options].map((o) => o.textContent)).toEqual(['No Project', 'P-1 · Fit-out', 'P-2 · Launch']);
    fireEvent.change(project, { target: { value: 'p2' } });
    expect((screen.getByLabelText('Line 2 Project') as HTMLSelectElement).options[0].textContent).toBe("Project: the bill's");
    fireEvent.change(screen.getByLabelText('Line 2 Project'), { target: { value: 'p1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    const sent = mutate.mock.calls[0][0];
    expect(sent.dimensions).toEqual({ 'd-proj': 'p2' });
    expect(sent.items.map((i: { dimensions?: unknown }) => i.dimensions)).toEqual([undefined, { 'd-proj': 'p1' }]);
  });

  it('sends reverse charge and a line whose input tax cannot be claimed', () => {
    render(<StandaloneBillForm defaultShopId="s-1" />);
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'v-1' } });
    fireEvent.change(screen.getByLabelText('Line 1 description'), { target: { value: 'Legal fees' } });
    fireEvent.change(screen.getByLabelText('Line 1 price'), { target: { value: '10000' } });
    fireEvent.change(screen.getByLabelText('Line 1 account'), { target: { value: 'rent' } });
    fireEvent.click(screen.getByLabelText(/^Reverse charge/));
    fireEvent.click(screen.getByLabelText('Line 1 claim input tax'));
    expect(screen.getByTestId('standalone-bill-totals')).toHaveTextContent('GST you pay under reverse charge 1,800.00 · Payable to the supplier (estimate) 10,000.00');
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        reverseCharge: true,
        items: [{ description: 'Legal fees', accountId: 'rent', quantity: 1, unitCost: 10000, gstRate: 18, hsnCode: undefined, itcEligible: false }],
      }),
      expect.anything(),
    );
  });

  it('sends a service period on a line, so its cost is deferred, once both dates are given', () => {
    render(<StandaloneBillForm defaultShopId="s-1" />);
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'v-1' } });
    fireEvent.change(screen.getByLabelText('Line 1 description'), { target: { value: 'Annual licence' } });
    fireEvent.change(screen.getByLabelText('Line 1 price'), { target: { value: '12000' } });
    fireEvent.change(screen.getByLabelText('Line 1 account'), { target: { value: 'rent' } });
    fireEvent.change(screen.getByLabelText('Line 1 service start'), { target: { value: '2026-12-01' } });
    expect(screen.getByText("Give each service period's start and end")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create bill' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Line 1 service end'), { target: { value: '2027-11-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ serviceStartDate: '2026-12-01', serviceEndDate: '2027-11-30' })] }), expect.anything());
  });

  it('sends a foreign currency and its rate, and takes the bill as an import of goods unless told otherwise', () => {
    render(<StandaloneBillForm defaultShopId="s-1" />);
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'v-1' } });
    fireEvent.change(screen.getByLabelText('Line 1 description'), { target: { value: 'Software licence' } });
    fireEvent.change(screen.getByLabelText('Line 1 price'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Line 1 account'), { target: { value: 'rent' } });
    fireEvent.change(screen.getByLabelText('Bill currency'), { target: { value: 'USD' } });
    fireEvent.change(screen.getByLabelText('Bill exchange rate'), { target: { value: '83.25' } });
    expect(screen.getByTestId('standalone-bill-import')).toHaveTextContent('A bill in USD: the prices are in USD, and no TDS is deducted.');
    // A bill in a foreign currency is an import by default (the server decides it the same way, so nothing is sent).
    expect(screen.getByLabelText('Supplier outside India (an import)')).toBeChecked();
    expect(screen.getByTestId('import-bill-note')).toHaveTextContent('An import of goods: the supplier charges no GST.');
    expect(screen.getByTestId('standalone-bill-totals')).toHaveTextContent(/^USD · Before GST 1,000.00/);
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ currency: 'USD', exchangeRate: 83.25 }), expect.anything());
    expect(mutate.mock.calls.at(-1)![0]).not.toHaveProperty('isImport');
    // Goods from abroad carry no GST: the line's GST is locked at 0% and sent as 0.
    expect(screen.getByLabelText('Line 1 GST')).toBeDisabled();
    expect(mutate.mock.calls.at(-1)![0]).toMatchObject({ items: [expect.objectContaining({ gstRate: 0 })] });
  });

  it('marks a bill from a supplier outside India an import of services under reverse charge (slice 9.4)', () => {
    render(<StandaloneBillForm defaultShopId="s-1" />);
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'v-1' } });
    fireEvent.change(screen.getByLabelText('Line 1 description'), { target: { value: 'Design services' } });
    fireEvent.change(screen.getByLabelText('Line 1 quantity'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Line 1 price'), { target: { value: '50000' } });
    fireEvent.change(screen.getByLabelText('Line 1 account'), { target: { value: 'rent' } });
    const imported = screen.getByLabelText('Supplier outside India (an import)');
    expect(imported).not.toBeChecked();
    fireEvent.click(imported);
    fireEvent.click(screen.getByLabelText(/^Reverse charge/));
    expect(screen.getByTestId('import-bill-note')).toHaveTextContent('An import of services: you pay the IGST under reverse charge.');
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ isImport: true, reverseCharge: true }), expect.anything());
  });
});
