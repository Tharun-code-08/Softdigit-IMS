import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StoreClosingPage } from './StoreClosingPage';

const apiGet = vi.fn();
const apiPost = vi.fn();
vi.mock('@/api/client', () => ({ api: { get: (...args: unknown[]) => apiGet(...args), post: (...args: unknown[]) => apiPost(...args) } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/shared/page-header', () => ({ PageHeader: ({ title, children }: { title: string; children?: ReactNode }) => <header><h1>{title}</h1>{children}</header> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const draft = { id: 'c1', closingDate: '2026-12-04', status: 'DRAFT', expectedCash: '1700.00', actualCash: null, shifts: [] };

async function openDay(day: Record<string, unknown>) {
  apiGet.mockResolvedValue({ data: { data: [day] } });
  render(<MemoryRouter><StoreClosingPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { pressed: false }));
}
const submitButton = () => screen.getByRole('button', { name: 'Submit closing' });

describe('StoreClosingPage: the reason for a cash difference', () => {
  beforeEach(() => {
    apiGet.mockReset();
    apiPost.mockReset();
    apiPost.mockResolvedValue({ data: { data: {} } });
  });

  it('asks for no reason when the count matches, and sends none', async () => {
    await openDay(draft);
    fireEvent.change(screen.getByLabelText('Actual counted cash'), { target: { value: '1700' } });
    expect(screen.queryByLabelText(/^Why it is/)).toBeNull();
    fireEvent.click(submitButton());
    expect(apiPost).toHaveBeenCalledWith('/store-closings/c1/submit', { actualCash: 1700 });
  });

  it('requires a reason when the count differs, saying by how much, and sends what was typed', async () => {
    await openDay(draft);
    fireEvent.change(screen.getByLabelText('Actual counted cash'), { target: { value: '1690' } });
    const reason = screen.getByLabelText('Why it is short by ₹10.00');
    expect(reason).toBeRequired();
    expect(submitButton()).toBeDisabled();
    fireEvent.change(reason, { target: { value: 'Change given twice' } });
    expect(submitButton()).toBeEnabled();
    fireEvent.click(submitButton());
    expect(apiPost).toHaveBeenCalledWith('/store-closings/c1/submit', { actualCash: 1690, varianceReason: 'Change given twice' });
  });

  it('offers an optional reason on a blind count (no customer_payment:read) and sends it only if typed', async () => {
    const { expectedCash: _hidden, ...blind } = draft;
    await openDay(blind);
    expect(screen.queryByText(/Expected cash/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Actual counted cash'), { target: { value: '1690' } });
    const reason = screen.getByLabelText('Reason, if the cash is over or short');
    expect(reason).not.toBeRequired();
    fireEvent.click(submitButton());
    expect(apiPost).toHaveBeenLastCalledWith('/store-closings/c1/submit', { actualCash: 1690 });
  });

  it('shows the approver the count and the reason given', async () => {
    await openDay({ ...draft, status: 'PENDING_APPROVAL', actualCash: '1690.00', variance: '-10.00', varianceReason: 'Change given twice' });
    expect(screen.getByTestId('closing-count')).toHaveTextContent('Counted ₹1690.00 · short ₹10.00');
    expect(screen.getByTestId('closing-count')).toHaveTextContent('Reason: Change given twice');
    expect(screen.queryByLabelText('Actual counted cash')).toBeNull();
  });
});
