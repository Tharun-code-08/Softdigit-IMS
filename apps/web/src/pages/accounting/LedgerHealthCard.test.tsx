import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { LedgerHealthCard } from './LedgerHealthCard';

const render = (ui: ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);
const healthResult = vi.fn();
const runMutate = vi.fn();
vi.mock('@/hooks/accounting/use-accounting-status', () => ({
  useLedgerHealth: () => healthResult(),
  useRunLedgerHealth: () => ({ mutate: runMutate, isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const run = (stockOk: boolean) => ({
  id: 'r1',
  status: stockOk ? 'OK' : 'ISSUES',
  trigger: 'SCHEDULED',
  ranAt: '2026-11-14T21:00:00.000Z',
  checks: [
    { key: 'ledger_balanced', title: 'Ledger balances', ok: true, detail: 'ok', differences: [] },
    {
      key: 'stock_matches',
      title: 'Stock In Hand matches the stock ledger',
      ok: stockOk,
      detail: stockOk ? 'Every shop agrees.' : '1 shop(s) differ.',
      differences: stockOk ? [] : [{ label: 'Main', ledger: '300.00', documents: '330.00', difference: '-30.00' }],
    },
  ],
});

describe('LedgerHealthCard', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the latest run, and where the books and documents differ', () => {
    healthResult.mockReturnValue({ isLoading: false, isError: false, data: [run(false)] });
    render(<LedgerHealthCard canRun />);
    expect(screen.getByTestId('ledger-health')).toHaveTextContent('Differences found · nightly check');
    expect(screen.getByRole('link', { name: 'All runs' })).toHaveAttribute('href', '/accounting/health');
    const stock = screen.getByTestId('health-stock_matches');
    expect(within(stock).getByText('1 shop(s) differ.')).toBeInTheDocument();
    expect(within(stock).getByText('-30.00')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }));
    expect(runMutate).toHaveBeenCalledTimes(1);
  });

  it('says when it has not run yet, and hides Run now without the permission', () => {
    healthResult.mockReturnValue({ isLoading: false, isError: false, data: [] });
    render(<LedgerHealthCard canRun={false} />);
    expect(screen.getByTestId('ledger-health')).toHaveTextContent('Not checked yet. It runs every night.');
    expect(screen.queryByRole('button', { name: 'Run now' })).not.toBeInTheDocument();
  });

  it('lists passed checks without details', () => {
    healthResult.mockReturnValue({ isLoading: false, isError: false, data: [run(true)] });
    render(<LedgerHealthCard canRun />);
    expect(screen.getByTestId('ledger-health')).toHaveTextContent('All checks passed');
    expect(screen.queryByText('Every shop agrees.')).not.toBeInTheDocument();
  });
});
