import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AccountingHomePage } from './AccountingHomePage';

const statusResult = vi.fn();
vi.mock('@/hooks/accounting/use-accounting-status', () => ({ useAccountingStatus: () => statusResult() }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/accounting']}>
      <AccountingHomePage />
    </MemoryRouter>,
  );
}

describe('AccountingHomePage', () => {
  beforeEach(() => statusResult.mockReset());

  it("shows the base currency, the current fiscal year and that the books aren't set up", () => {
    statusResult.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        books: 'NOT_SET_UP',
        baseCurrency: 'INR',
        timeZone: 'Asia/Kolkata',
        fiscalYearStartMonth: 4,
        currentFiscalYear: { label: '2026-27', start: '2026-04-01', end: '2027-03-31' },
      },
    });
    renderPage();
    expect(screen.getByTestId('accounting-base-currency')).toHaveTextContent('INR');
    expect(screen.getByTestId('accounting-fiscal-year')).toHaveTextContent('2026-27');
    expect(screen.getByText('1 Apr 2026 – 31 Mar 2027')).toBeInTheDocument();
    expect(screen.getByText('Your books are not set up yet')).toBeInTheDocument();
  });

  it('shows a loading placeholder while the status loads', () => {
    statusResult.mockReturnValue({ isLoading: true, isError: false, data: undefined });
    renderPage();
    expect(screen.getByLabelText('Loading accounting status')).toBeInTheDocument();
  });

  it('says so when the status cannot be loaded', () => {
    statusResult.mockReturnValue({ isLoading: false, isError: true, data: undefined });
    renderPage();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the accounting status');
  });
});
