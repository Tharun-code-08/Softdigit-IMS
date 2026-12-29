import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { TrialBalancePage } from './TrialBalancePage';
import { drCr } from './GeneralLedgerPage';

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

const tbResult = vi.fn();
vi.mock('@/hooks/accounting/use-dimensions', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDimensions: () => ({ data: [] }),
  useProfitAndLossByDimension: () => ({ data: undefined, isLoading: false, isError: false }),
}));
vi.mock('@/hooks/accounting/use-journal-entries', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-journal-entries')>()),
  useTrialBalance: () => tbResult(),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));

const zero = { debit: '0.00', credit: '0.00' };
const tb = (balanced: boolean) => ({
  from: '2026-04-01',
  to: '2026-11-14',
  balanced,
  rows: [
    { accountId: 'a-rent', code: '5202', name: 'Office Rent', rootType: 'EXPENSE', accountType: null, parentId: 'g', opening: zero, period: { debit: '6000.00', credit: '0.00' }, closing: { debit: '6000.00', credit: '0.00' } },
    { accountId: 'a-cash', code: '1131', name: 'Cash', rootType: 'ASSET', accountType: 'CASH', parentId: 'g', opening: zero, period: { debit: '0.00', credit: '6000.00' }, closing: { debit: '0.00', credit: '6000.00' } },
  ],
  totals: { opening: zero, period: { debit: '6000.00', credit: '6000.00' }, closing: { debit: '6000.00', credit: '6000.00' } },
});

describe('TrialBalancePage', () => {
  beforeEach(() => tbResult.mockReset());

  it('lists accounts with links to their ledger and the column totals', () => {
    tbResult.mockReturnValue({ isLoading: false, isError: false, data: tb(true) });
    render(
      <MemoryRouter>
        <TrialBalancePage />
      </MemoryRouter>,
    );
    expect(screen.getByText('1 Apr 2026 – 14 Nov 2026 (fiscal year to date)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Office Rent/ })).toHaveAttribute('href', expect.stringMatching(/^\/accounting\/reports\/general-ledger\?accountId=a-rent&from=.+&to=.+$/));
    expect(screen.getByTestId('trial-balance-totals')).toHaveTextContent('6,000.00');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens the ledger of an account whose row is clicked', () => {
    tbResult.mockReturnValue({ isLoading: false, isError: false, data: tb(true) });
    render(
      <MemoryRouter>
        <TrialBalancePage />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: /Office Rent/ }).closest('tr')!.lastElementChild!);
    expect(screen.getByTestId('where').textContent).toBe('/accounting/reports/general-ledger?accountId=a-rent&from=2026-04-01&to=2026-11-14');
  });

  it('warns loudly when debits and credits disagree', () => {
    tbResult.mockReturnValue({ isLoading: false, isError: false, data: tb(false) });
    render(
      <MemoryRouter>
        <TrialBalancePage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Debits and credits do not agree');
  });

  it('shows ledger balances as Dr / Cr', () => {
    expect(drCr('1500.00')).toBe('1,500.00 Dr');
    expect(drCr('-250.5')).toBe('250.50 Cr');
    expect(drCr('0.00')).toBe('0.00');
  });
});
