import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { api } from '@/api/client';
import { DayShifts, StoreClosingPage } from './StoreClosingPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DayShifts (B4b)', () => {
  it("lists the day's till shifts: each closed one's float and count, and an open one to close first", () => {
    render(
      <DayShifts
        shifts={[
          { id: 's1', status: 'CLOSED', posProfile: { name: 'Counter 1' }, openingCash: '500', openedAt: '2026-11-23T03:30:00.000Z', closedAt: '2026-11-23T08:30:00.000Z', expectedCash: '736', actualCash: '730', variance: '-6', varianceReason: 'Change given twice' },
          { id: 's2', status: 'OPEN', posProfile: null, openingCash: '200', openedAt: '2026-11-23T09:00:00.000Z', closedAt: null, expectedCash: '200', actualCash: null, variance: '0', varianceReason: null },
        ]}
      />,
    );
    const list = screen.getByTestId('closing-shifts');
    expect(list).toHaveTextContent('Counter 1');
    expect(list).toHaveTextContent('Float ₹500.00 · expected ₹736.00 · counted ₹730.00 · short ₹6.00 (Change given twice)');
    expect(list).toHaveTextContent('Shop till');
    expect(list).toHaveTextContent('Still open: close it on the till before submitting');
  });

  it('shows nothing for a day without shifts', () => {
    const { container } = render(<DayShifts shifts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('the expected cash of a store day', () => {
  // The answer to opening the day has no live figures; the list has them.
  const opened = { id: 'd1', closingDate: '2027-01-03T00:00:00.000Z', status: 'DRAFT', openingCash: '1000', cashSales: '0', cashRefunds: '0', cashExpenses: '0', expectedCash: '0', actualCash: null };
  const live = { ...opened, cashSales: '500', cashRefunds: '50', cashExpenses: '200', expectedCash: '1250', shifts: [] };

  async function openToday(list: object[]) {
    vi.mocked(api.get).mockResolvedValueOnce({ data: { data: [] } }).mockResolvedValue({ data: { data: list } });
    vi.mocked(api.post).mockResolvedValue({ data: { data: opened } });
    render(<MemoryRouter><StoreClosingPage /></MemoryRouter>);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Open today/ }));
    return user;
  }

  it('says what it is made of, with what was paid from the drawer', async () => {
    await openToday([live]);
    const figures = within(await screen.findByTestId('closing-expected'));
    await waitFor(() => expect(figures.getByText('Expected cash').nextElementSibling).toHaveTextContent('₹1250.00'));
    const value = (label: string) => figures.getByText(label).nextElementSibling?.textContent;
    expect(value('Opening cash')).toBe('₹1000.00');
    expect(value('Cash received')).toBe('₹500.00');
    expect(value('Handed back in cash')).toBe('− ₹50.00');
    expect(value('Cash expenses and suppliers paid in cash')).toBe('− ₹200.00');
  });

  it('takes a count that matches the live figure as matching, and no reason is made up for it', async () => {
    const user = await openToday([live]);
    await waitFor(() => expect(screen.getByTestId('closing-expected')).toHaveTextContent('₹1250.00'));
    await user.type(screen.getByLabelText('Actual counted cash'), '1250');
    await user.click(screen.getByRole('button', { name: 'Submit closing' }));
    expect(api.post).toHaveBeenLastCalledWith('/store-closings/d1/submit', { actualCash: 1250, varianceReason: undefined });
  });

  async function rejectWith(user: ReturnType<typeof userEvent.setup>, reason: string) {
    const button = await screen.findByRole('button', { name: 'Reject' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Reject the closing' }));
    await user.type(dialog.getByLabelText('Why it is rejected'), reason);
    await user.click(dialog.getByRole('button', { name: 'Reject' }));
    return dialog;
  }

  it('asks why a closing is rejected, and says it to whoever counts again', async () => {
    const user = await openToday([{ ...live, status: 'PENDING_APPROVAL' }]);
    const dialog = await rejectWith(user, '   ');
    // So far only the day was opened.
    expect(api.post).toHaveBeenCalledTimes(1);

    const reason = 'One note of 500 was counted twice';
    vi.mocked(api.get).mockResolvedValue({ data: { data: [{ ...live, status: 'REJECTED', rejectionReason: reason }] } });
    await user.type(dialog.getByLabelText('Why it is rejected'), reason);
    await user.click(dialog.getByRole('button', { name: 'Reject' }));
    expect(api.post).toHaveBeenLastCalledWith('/store-closings/d1/reject', { reason });
    expect(await screen.findByText(`Rejected: ${reason}`)).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('keeps the reason that was typed when the server refuses', async () => {
    const user = await openToday([{ ...live, status: 'PENDING_APPROVAL' }]);
    vi.mocked(api.post).mockRejectedValue({ response: { data: { message: 'Only an owner or admin may reject a closing' } } });
    const dialog = await rejectWith(user, 'Count again');
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Reject' })).toBeEnabled());
    expect(dialog.getByLabelText('Why it is rejected')).toHaveValue('Count again');
  });

  it('offers the next step once the day has moved on', async () => {
    await openToday([{ ...live, status: 'APPROVED' }]);
    expect(await screen.findByRole('button', { name: 'Finalize closing' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit closing' })).toBeNull();
  });
});
