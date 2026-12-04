import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ShiftPanel } from './ShiftPanel';
import type { PosShift } from '@/hooks/use-pos-shifts';

const open = vi.fn();
const close = vi.fn();
vi.mock('@/hooks/use-pos-shifts', () => ({
  useOpenShift: () => ({ mutate: open, isPending: false }),
  useCloseShift: () => ({ mutate: close, isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const till = { id: 'p1', name: 'Counter 1', requiresShift: false };
const shift: PosShift = {
  id: 'sh1',
  shopId: 's-1',
  posProfileId: 'p1',
  businessDate: '2026-11-23',
  status: 'OPEN',
  openingCash: '500',
  openedAt: '2026-11-23T03:30:00.000Z',
  openedByName: 'Asha',
  salesCount: 3,
  salesTotal: '354',
  paymentTotals: { CASH: 236, UPI: 118 },
  cashSales: '236',
  expectedCash: '736',
  actualCash: null,
  variance: '0',
  varianceReason: null,
  closedAt: null,
  closedByName: null,
};

describe('ShiftPanel', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens a shift on the till with the float in the drawer', () => {
    render(<ShiftPanel shopId="s-1" profile={till} shift={null} canEdit />);
    expect(screen.getByTestId('pos-shift')).toHaveTextContent('No shift is open on Counter 1.');
    fireEvent.change(screen.getByLabelText('Opening cash'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open shift' }));
    expect(open).toHaveBeenCalledWith({ shopId: 's-1', posProfileId: 'p1', openingCash: 500 }, expect.anything());
  });

  it('opens the shop till shift when there are no till profiles, and offers nothing without shop:write', () => {
    const { unmount } = render(<ShiftPanel shopId="s-1" profile={null} shift={null} canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Open shift' }));
    expect(open).toHaveBeenCalledWith({ shopId: 's-1', openingCash: 0 }, expect.anything());
    unmount();
    render(<ShiftPanel shopId="s-1" profile={till} shift={shift} canEdit={false} />);
    expect(screen.queryByRole('button', { name: 'Close shift' })).toBeNull();
  });

  it('closes the shift with the counted cash, asking why when it differs from the expected cash', () => {
    render(<ShiftPanel shopId="s-1" profile={till} shift={shift} canEdit />);
    const panel = screen.getByTestId('pos-shift');
    expect(panel).toHaveTextContent('Asha');
    expect(panel).toHaveTextContent('3 sales');
    expect(panel).toHaveTextContent('Cash expected ₹736.00');
    fireEvent.click(screen.getByRole('button', { name: 'Close shift' }));
    const form = screen.getByRole('form', { name: 'Close shift' });
    expect(within(form).getByTestId('shift-takings')).toHaveTextContent('Cash₹236.00');
    expect(within(form).getByTestId('shift-takings')).toHaveTextContent('UPI₹118.00');

    // Short by 6: a reason is needed before it can close.
    fireEvent.change(within(form).getByLabelText('Counted cash'), { target: { value: '730' } });
    const submit = within(form).getByRole('button', { name: 'Close shift' });
    expect(submit).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Why it is short by ₹6.00'), { target: { value: 'Change given twice' } });
    fireEvent.click(submit);
    expect(close).toHaveBeenCalledWith({ id: 'sh1', actualCash: 730, varianceReason: 'Change given twice' }, expect.anything());

    // A count that matches needs no reason.
    fireEvent.change(within(form).getByLabelText('Counted cash'), { target: { value: '736' } });
    expect(within(form).queryByLabelText(/Why it is/)).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: 'Close shift' }));
    expect(close).toHaveBeenLastCalledWith({ id: 'sh1', actualCash: 736 }, expect.anything());
  });

  it('closes a blind shift (no customer_payment:read): no takings or expected cash, an optional reason', () => {
    const blind: PosShift = { ...shift, paymentTotals: undefined, cashSales: undefined, expectedCash: undefined, actualCash: undefined, variance: undefined, varianceReason: undefined };
    render(<ShiftPanel shopId="s-1" profile={till} shift={blind} canEdit />);
    const panel = screen.getByTestId('pos-shift');
    expect(panel).not.toHaveTextContent('Cash expected');
    fireEvent.click(within(panel).getByRole('button', { name: 'Close shift' }));
    expect(screen.queryByTestId('shift-takings')).toBeNull();
    fireEvent.change(screen.getByLabelText('Counted cash'), { target: { value: '700' } });
    const submit = within(screen.getByRole('form', { name: 'Close shift' })).getByRole('button', { name: 'Close shift' });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(close).toHaveBeenLastCalledWith({ id: 'sh1', actualCash: 700 }, expect.anything());
    fireEvent.change(screen.getByLabelText('Reason, if the cash is over or short'), { target: { value: 'Change given twice' } });
    fireEvent.click(submit);
    expect(close).toHaveBeenLastCalledWith({ id: 'sh1', actualCash: 700, varianceReason: 'Change given twice' }, expect.anything());
  });
});
