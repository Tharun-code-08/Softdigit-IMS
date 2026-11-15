import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { FxRevaluation, RevaluationPreview } from '@/hooks/accounting/use-fx-revaluations';
import { FxRevaluationSection } from './FxRevaluationSection';

const postMutate = vi.fn();
const cancelMutate = vi.fn();
const asked: (string | null)[] = [];
let preview: RevaluationPreview | undefined;
let history: FxRevaluation[] = [];

vi.mock('@/hooks/accounting/use-fx-revaluations', () => ({
  useFxRevaluations: () => ({ data: history }),
  useFxRevaluationPreview: (date: string | null) => {
    asked.push(date);
    return { data: date ? preview : undefined, isFetching: false, error: null };
  },
  usePostFxRevaluation: () => ({ mutate: postMutate, isPending: false }),
  useCancelFxRevaluation: () => ({ mutate: cancelMutate, isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const line = (over: Partial<RevaluationPreview['lines'][number]>): RevaluationPreview['lines'][number] => ({
  documentType: 'INVOICE',
  documentId: 'i-1',
  documentNumber: 'INV-00012',
  partyType: 'CUSTOMER',
  partyId: 'c-1',
  shopId: 's-1',
  currency: 'USD',
  openAmount: '600',
  documentRate: '83',
  closingRate: '84',
  carryingValue: '49800',
  revaluedValue: '50400',
  difference: '600',
  ...over,
});

describe('FxRevaluationSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asked.length = 0;
    history = [];
    preview = {
      date: '2026-11-30',
      baseCurrency: 'INR',
      lines: [line({}), line({ documentType: 'SUPPLIER_BILL', documentId: 'b-1', documentNumber: 'SBILL-00003', partyType: 'SUPPLIER', partyId: 'v-1', openAmount: '500', carryingValue: '41500', revaluedValue: '42000', difference: '500' })],
      totals: { gain: '600', loss: '500', net: '100' },
      problems: [],
      existingId: null,
    };
  });

  it('previews the documents restated on a date, then posts it', () => {
    render(<FxRevaluationSection asOf="2026-11-30" canClose />);
    expect(screen.queryByTestId('fx-revaluation-preview')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(asked.at(-1)).toBe('2026-11-30');
    const table = screen.getByTestId('fx-revaluation-preview');
    expect(table).toHaveTextContent('INV-00012receivable');
    expect(table).toHaveTextContent('gain 600.00');
    // A payable owed more is a loss.
    expect(table).toHaveTextContent('SBILL-00003payable');
    expect(table).toHaveTextContent('loss 500.00');
    expect(screen.getByTestId('fx-revaluation-totals')).toHaveTextContent('Unrealized gain INR 600.00 · loss 500.00 · net gain 100.00');
    fireEvent.change(screen.getByLabelText('Revaluation remarks'), { target: { value: 'November' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post revaluation' }));
    expect(postMutate).toHaveBeenCalledWith({ date: '2026-11-30', remarks: 'November' }, expect.anything());
  });

  it('will not post with a currency missing its rate, or over a revaluation already posted, or without the permission', () => {
    preview = { ...preview!, problems: ['There is no EUR exchange rate on or before 2026-11-30; enter one under Exchange rates'] };
    const { rerender } = render(<FxRevaluationSection asOf="2026-11-30" canClose />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByRole('alert')).toHaveTextContent('no EUR exchange rate');
    expect(screen.getByRole('button', { name: 'Post revaluation' })).toBeDisabled();
    preview = { ...preview!, problems: [], existingId: 'r-1' };
    rerender(<FxRevaluationSection asOf="2026-11-30" canClose />);
    expect(screen.getByText(/Already revalued on/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post revaluation' })).toBeDisabled();
    rerender(<FxRevaluationSection asOf="2026-11-30" canClose={false} />);
    expect(screen.queryByRole('button', { name: 'Post revaluation' })).not.toBeInTheDocument();
  });

  it('lists past revaluations and cancels one with a reason', () => {
    history = [
      { id: 'r-2', revaluationDate: '2026-11-30T00:00:00.000Z', status: 'POSTED', totalGain: '600', totalLoss: '500', remarks: 'November', createdAt: '', cancelledAt: null, cancelReason: null, _count: { lines: 2 } },
      { id: 'r-1', revaluationDate: '2026-10-31T00:00:00.000Z', status: 'CANCELLED', totalGain: '10', totalLoss: '0', remarks: null, createdAt: '', cancelledAt: '', cancelReason: 'Wrong rate', _count: { lines: 1 } },
    ];
    render(<FxRevaluationSection asOf="2026-11-30" canClose />);
    const rows = screen.getByTestId('fx-revaluation-history');
    expect(rows).toHaveTextContent('Cancelled: Wrong rate');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const confirm = screen.getByRole('button', { name: 'Cancel it' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Cancel reason'), { target: { value: 'Rate was wrong' } });
    fireEvent.click(confirm);
    expect(cancelMutate).toHaveBeenCalledWith({ id: 'r-2', reason: 'Rate was wrong' }, expect.anything());
  });
});
