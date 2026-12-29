import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { GeneralLedgerPage } from './GeneralLedgerPage';

vi.mock('@/hooks/accounting/use-accounting-status', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useGlAccounts: () => ({ data: [{ id: 'a-rent', code: '5202', name: 'Office Rent', isGroup: false }] }),
}));
vi.mock('@/hooks/accounting/use-journal-entries', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-journal-entries')>()),
  useGeneralLedger: () => ({
    isLoading: false,
    isError: false,
    data: {
      account: { code: '5202', name: 'Office Rent' },
      from: '2026-04-01',
      to: '2026-11-14',
      openingBalance: '0.00',
      lines: [
        { entryId: 'e1', sourceId: 'je-1', sourceType: 'JOURNAL_ENTRY', postingDate: '2026-11-10', reference: 'JV-1', description: 'Shop rent', debit: '6000.00', credit: '0.00', balance: '6000.00' },
        { entryId: 'e2', sourceId: 'x', sourceType: 'JOURNAL_ENTRY', postingDate: '2026-11-11', reference: null, description: 'No document', debit: '1.00', credit: '0.00', balance: '6001.00' },
      ],
      totals: { debit: '6001.00', credit: '0.00' },
      closingBalance: '6001.00',
      truncated: false,
    },
  }),
}));
vi.mock('@/hooks/accounting/use-dimensions', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-dimensions')>()),
  useDimensions: () => ({ data: [] }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

describe('GeneralLedgerPage', () => {
  it('opens the document of a line that is clicked, and nothing for a line without one', () => {
    render(
      <MemoryRouter initialEntries={['/accounting/reports/general-ledger?accountId=a-rent']}>
        <GeneralLedgerPage />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText('No document'));
    expect(screen.getByTestId('where').textContent).toBe('/accounting/reports/general-ledger');
    fireEvent.click(screen.getByText('Shop rent'));
    expect(screen.getByTestId('where').textContent).toBe('/accounting/journals/je-1');
  });
});
