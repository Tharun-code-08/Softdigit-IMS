import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReceiptBillPreview } from '@/hooks/use-supplier-bills';
import { ReceiptBillForm } from './ReceiptBillForm';
import { changeField } from '@/test/choose';

const mutateAsync = vi.fn().mockResolvedValue({ id: 'b-1' });
const previewCalls: unknown[] = [];
let preview: ReceiptBillPreview;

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
vi.mock('@/hooks/use-supplier-bills', () => ({
  useCreateSupplierBillFromGr: () => ({ mutateAsync, isPending: false }),
  useReceiptBillPreview: (grId: string, payload: unknown) => {
    previewCalls.push({ grId, payload });
    return { data: grId ? preview : undefined, isFetching: false, error: null };
  },
}));
vi.mock('@/hooks/use-goods-receipts', () => ({
  useGoodsReceipts: () => ({ data: { items: [{ id: 'gr-1', grNumber: 'GR-0007', supplierName: 'Acme Traders' }] } }),
  useGoodsReceipt: (id: string) => ({
    data: id
      ? {
          id,
          items: [
            { id: 'i1', productId: 'p1', quantity: 10, purchaseRate: 30, product: { description: 'Basmati rice 5 kg' } },
            { id: 'i2', productId: 'p2', quantity: 2, purchaseRate: 400000, product: { description: 'Hatchback' } },
          ],
        }
      : undefined,
  }),
}));
// The debounce is immediate here, so each change asks for its preview at once.
vi.mock('@/hooks/use-debounced-value', () => ({ useDebouncedValue: <T,>(value: T) => value }));
vi.mock('@/components/shared', () => ({
  DocumentReferenceSelect: ({ items, value, onValueChange }: { items: { id: string; grNumber: string }[]; value: string; onValueChange: (v: string) => void }) => (
    <select aria-label="Posted GR" value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="">Select</option>
      {items.map((i) => (
        <option key={i.id} value={i.id}>
          {i.grNumber}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The currency picker needs the books' currencies; here a plain select stands in for it.
vi.mock('@/components/fx/ForeignCurrencyFields', () => ({
  BillCurrencyFields: ({ currency, onChange }: { currency: string; onChange: (next: { currency: string; rate: string }) => void }) => (
    <select aria-label="Bill currency" value={currency || 'INR'} onChange={(e) => onChange({ currency: e.target.value === 'INR' ? '' : e.target.value, rate: '' })}>
      <option value="INR">INR</option>
      <option value="USD">USD</option>
    </select>
  ),
}));

const line = (over: Partial<ReceiptBillPreview['lines'][number]>): ReceiptBillPreview['lines'][number] => ({
  lineNo: 1,
  grItemId: 'i1',
  productId: 'p1',
  productCode: 'RICE5',
  description: 'Basmati rice 5 kg',
  quantity: '10',
  uom: 'NOS',
  receiptRate: '30',
  unitCost: '30',
  gstRate: '5',
  rateSource: 'PRODUCT',
  hsnCode: null,
  taxableValue: '300',
  cgstAmount: '7.5',
  sgstAmount: '7.5',
  igstAmount: '0',
  cessAmount: '0',
  lineValue: '315',
  itcEligible: true,
  ...over,
});

function bill(over: Partial<ReceiptBillPreview> = {}): ReceiptBillPreview {
  return {
    goodsReceiptId: 'gr-1',
    grNumber: 'GR-0007',
    supplier: { id: 'v-1', supplierName: 'Acme Traders', taxId: '29BBBBB0000B1Z5', registered: true },
    supplyType: 'INTRA_STATE',
    reverseCharge: false,
    receiptValue: '800300',
    varianceAmount: '0',
    overBilling: null,
    lines: [
      line({}),
      line({ lineNo: 2, grItemId: 'i2', productId: 'p2', description: 'Hatchback', quantity: '2', receiptRate: '400000', unitCost: '400000', gstRate: '28', rateSource: 'HSN', hsnCode: '8703', taxableValue: '800000', cgstAmount: '112000', sgstAmount: '112000', cessAmount: '96200', lineValue: '1120200' }),
    ],
    totals: { totalValue: '1120515', taxableValue: '800300', totalCgst: '112007.5', totalSgst: '112007.5', totalIgst: '0', totalCess: '96200' },
    taxTotal: '320215',
    blockedTax: '0',
    reverseChargeTax: '0',
    ...over,
  };
}

describe('ReceiptBillForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    previewCalls.length = 0;
    preview = bill();
  });

  it("shows each line's GST as the server works it out, and the totals", () => {
    render(<ReceiptBillForm shopId="s-1" />);
    fireEvent.change(screen.getByLabelText('Posted GR'), { target: { value: 'gr-1' } });
    expect(screen.getByTestId('receipt-bill-supplier')).toHaveTextContent('Acme Traders · GSTIN 29BBBBB0000B1Z5 · in-state: CGST + SGST');
    expect(screen.getByText('5% (product)')).toBeInTheDocument();
    expect(screen.getByText('28% (HSN 8703)')).toBeInTheDocument();
    expect(screen.getByTestId('gr-bill-totals')).toHaveTextContent('Before GST 8,00,300.00 · CGST 1,12,007.50 · SGST 1,12,007.50 · Cess 96,200.00 · Total 11,20,515.00');
    expect(previewCalls.at(-1)).toEqual({ grId: 'gr-1', payload: {} });
  });

  it("sends the supplier's price, a GST rate, blocked credit and reverse charge, and creates the bill with them", async () => {
    render(<ReceiptBillForm shopId="s-1" />);
    fireEvent.change(screen.getByLabelText('Posted GR'), { target: { value: 'gr-1' } });
    fireEvent.change(screen.getByLabelText('Supplier price for Basmati rice 5 kg'), { target: { value: '31.5' } });
    changeField(screen.getByLabelText('GST rate for Hatchback'), { target: { value: '12' } });
    fireEvent.click(screen.getByLabelText('Claim input tax on Hatchback'));
    fireEvent.click(screen.getByLabelText(/^Reverse charge/));
    const lines = [
      { grItemId: 'i1', unitCost: 31.5 },
      { grItemId: 'i2', gstRate: 12, itcEligible: false },
    ];
    expect(previewCalls.at(-1)).toEqual({ grId: 'gr-1', payload: { reverseCharge: true, lines } });

    fireEvent.change(screen.getByLabelText("Supplier's invoice no."), { target: { value: 'AT/991' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    await vi.waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ grId: 'gr-1', supplierInvoiceNumber: 'AT/991', reverseCharge: true, lines }));
  });

  it('under reverse charge shows what the supplier is owed and the GST you pay', () => {
    preview = bill({ reverseCharge: true, totals: { ...bill().totals, totalValue: '800300' }, reverseChargeTax: '320215' });
    render(<ReceiptBillForm shopId="s-1" />);
    fireEvent.change(screen.getByLabelText('Posted GR'), { target: { value: 'gr-1' } });
    expect(screen.getByTestId('gr-bill-totals')).toHaveTextContent('Payable to the supplier 8,00,300.00 · GST you pay under reverse charge 3,20,215.00');
  });

  it("explains a supplier without a GSTIN, and refuses a bill above the receipt's allowance", () => {
    preview = bill({
      supplier: { id: 'v-2', supplierName: 'Local Farm', taxId: null, registered: false },
      lines: [line({ gstRate: '0', rateSource: 'NONE', cgstAmount: '0', sgstAmount: '0', lineValue: '300' })],
      overBilling: { allowancePercent: '0', ceiling: '300', message: "The bill comes to 315.00 before GST, more than the receipt's 300.00" },
      varianceAmount: '15',
    });
    render(<ReceiptBillForm shopId="s-1" />);
    fireEvent.change(screen.getByLabelText('Posted GR'), { target: { value: 'gr-1' } });
    expect(screen.getByTestId('receipt-bill-supplier')).toHaveTextContent('no GSTIN, so its lines carry no GST unless you give a rate or choose reverse charge');
    expect(screen.getByText('none: no GSTIN')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent("more than the receipt's 300.00");
    expect(screen.getByRole('button', { name: 'Create bill' })).toBeDisabled();
  });

  it('bills in a foreign currency: typed prices go with the currency, and the variance shows in the base currency', async () => {
    preview = bill({ currency: 'USD', exchangeRate: '83', baseCurrency: 'INR', taxableInBase: '800383', varianceAmount: '83', totals: { ...bill().totals, taxableValue: '9642.17' } });
    render(<ReceiptBillForm shopId="s-1" />);
    fireEvent.change(screen.getByLabelText('Posted GR'), { target: { value: 'gr-1' } });
    const price = () => screen.getByLabelText('Supplier price for Basmati rice 5 kg') as HTMLInputElement;
    fireEvent.change(price(), { target: { value: '31.5' } });
    // A price typed in one currency means nothing in another: switching clears it.
    fireEvent.change(screen.getByLabelText('Bill currency'), { target: { value: 'USD' } });
    expect(price().value).toBe('');
    expect(screen.getByTestId('receipt-bill-import')).toHaveTextContent('A bill in USD: the supplier');
    // In a foreign currency even a price equal to the receipt's (30, in rupees) is the supplier's price in dollars.
    fireEvent.change(price(), { target: { value: '30' } });
    const lines = [{ grItemId: 'i1', unitCost: 30 }];
    expect(previewCalls.at(-1)).toEqual({ grId: 'gr-1', payload: { currency: 'USD', lines } });
    expect(screen.getByTestId('gr-bill-variance')).toHaveTextContent("the bill is USD 9,642.17 (8,00,383.00 INR at 83) against the receipt's 8,00,300.00: a difference of 83.00");
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    await vi.waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ grId: 'gr-1', currency: 'USD', lines }));
  });
});
