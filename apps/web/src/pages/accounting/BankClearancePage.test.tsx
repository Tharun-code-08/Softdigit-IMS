import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { choose } from '@/test/choose';
import { BankClearancePage } from './BankClearancePage';

const render = () =>
  rtlRender(
    <MemoryRouter initialEntries={['/accounting/reports/bank-clearance?account=b-hdfc']}>
      <BankClearancePage />
    </MemoryRouter>,
  );

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

const clearanceHook = vi.fn();
const download = vi.fn();
const account = { id: 'b-hdfc', glAccountId: 'gl-1121', shopId: null, bankName: 'HDFC Bank', accountNumber: '50200012345678', isDefault: true, isActive: true, glAccount: { id: 'gl-1121', code: '1121', name: 'Bank' } };
const row = (r: Record<string, unknown>) => ({ reference: null, outsideReference: null, description: null, sourceId: 'doc', against: null, clearedOn: null, method: null, daysToClear: null, ...r });
const summary = {
  bankAccount: { id: 'b-hdfc', bankName: 'HDFC Bank', accountNumber: '50200012345678' },
  period: { from: '2026-11-01', to: '2026-11-15' },
  status: 'ALL',
  rows: [
    row({ id: 'g1', side: 'IN', amount: '300.00', postingDate: '2026-11-15', reference: 'RCPT-00007', sourceType: 'PAYMENT_RECEIPT', against: 'Walk-in Customer', clearedOn: '2026-11-15', method: 'AUTO', daysToClear: 0 }),
    row({ id: 'g2', side: 'OUT', amount: '1180.00', postingDate: '2026-11-12', reference: 'JV-2026-27-00003', outsideReference: 'LOCK-1', sourceType: 'JOURNAL_ENTRY', sourceId: 'je-3', against: '5203 Office Rent' }),
  ],
  totals: { count: 2, clearedIn: { count: 1, amount: '300.00' }, clearedOut: { count: 0, amount: '0.00' }, unclearedIn: { count: 0, amount: '0.00' }, unclearedOut: { count: 1, amount: '1180.00' } },
  truncated: false,
};

vi.mock('@/hooks/accounting/use-banking', () => ({
  useBankAccounts: () => ({ data: [account], isLoading: false }),
  useBankClearance: (...args: unknown[]) => {
    clearanceHook(...args);
    return { data: summary };
  },
  downloadBankClearanceCsv: (...args: unknown[]) => download(...args),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('BankClearancePage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the period totals and each posting with when and how the bank cleared it', () => {
    render();
    expect(clearanceHook).toHaveBeenCalledWith('b-hdfc', { from: '', to: '', status: 'ALL' });
    const totals = screen.getByTestId('clearance-totals');
    expect(totals).toHaveTextContent('Money in, cleared300.001 posting');
    expect(totals).toHaveTextContent('Money out, not cleared1,180.001 posting');
    const rows = screen.getByTestId('clearance-rows');
    expect(rows).toHaveTextContent('Customer receipt RCPT-00007');
    expect(rows).toHaveTextContent('Walk-in Customer');
    expect(rows).toHaveTextContent('Matched automatically');
    expect(rows).toHaveTextContent('LOCK-1');
    expect(rows).toHaveTextContent('Not cleared');
    expect(screen.getByRole('link', { name: 'JV-2026-27-00003' })).toHaveAttribute('href', '/accounting/journals/je-3');
  });

  it('filters by period and status, and downloads the CSV', () => {
    render();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-01' } });
    choose(screen.getByLabelText('Show'), 'Not cleared');
    expect(clearanceHook).toHaveBeenLastCalledWith('b-hdfc', { from: '2026-10-01', to: '', status: 'UNCLEARED' });
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(download).toHaveBeenCalledWith('b-hdfc', { from: '2026-10-01', to: '', status: 'UNCLEARED' }, { from: '2026-11-01', to: '2026-11-15' });
  });

  it('opens the document of a row that is clicked', () => {
    rtlRender(
      <MemoryRouter initialEntries={['/accounting/reports/bank-clearance?account=b-hdfc']}>
        <BankClearancePage />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText('5203 Office Rent'));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/accounting\/journals\/je-3$/);
  });
});
