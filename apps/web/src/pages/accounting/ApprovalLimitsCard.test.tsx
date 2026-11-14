import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { AccountingStatus } from '@/hooks/accounting/use-accounting-status';
import { ApprovalLimitsCard } from './ApprovalLimitsCard';

const mutate = vi.fn();
vi.mock('@/hooks/accounting/use-accounting-status', () => ({ useUpdateBooksSettings: () => ({ mutate, isPending: false }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const status = { journalApprovalThreshold: '100000.00', paymentApprovalThreshold: null } as AccountingStatus;

describe('ApprovalLimitsCard', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves both limits, a blank one as none', () => {
    render(<ApprovalLimitsCard status={status} canEdit />);
    expect(screen.getByLabelText('Journal approval limit')).toHaveValue('100000');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Payment approval limit'), { target: { value: '50000' } });
    fireEvent.change(screen.getByLabelText('Journal approval limit'), { target: { value: '' } });
    fireEvent.click(save);
    expect(mutate).toHaveBeenCalledWith({ journalApprovalThreshold: null, paymentApprovalThreshold: 50000, overBillingPercent: 0 }, expect.anything());
  });

  it('only shows the limits to someone who cannot change them', () => {
    render(<ApprovalLimitsCard status={status} canEdit={false} />);
    expect(screen.getByTestId('approval-limits')).toHaveTextContent('1,00,000.00 or more needs approval');
    expect(screen.getByTestId('approval-limits')).toHaveTextContent('No approval needed');
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });
});
