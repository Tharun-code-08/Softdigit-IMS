import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField } from '@/test/choose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PartyTaxList, PartyTaxQuery, PartyTaxRow } from '@/hooks/compliance/use-party-tax';
import { PartyTaxIdentityPage } from './PartyTaxIdentityPage';

// Compliance "Party tax identity": GSTIN, PAN and a supplier's TDS section in one list (GSTIN and PAN can also be set on the forms).

const updateMutate = vi.fn();
const asked: PartyTaxQuery[] = [];
const state: { data?: PartyTaxList; granted: string[] } = { granted: ['compliance:write'] };

vi.mock('@/hooks/compliance/use-party-tax', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/compliance/use-party-tax')>()),
  usePartyTax: (query: PartyTaxQuery) => {
    asked.push(query);
    return { data: state.data, isLoading: false, error: null };
  },
  useUpdatePartyTax: () => ({ mutate: updateMutate, isPending: false }),
}));
vi.mock('@/hooks/compliance/use-tds', () => ({
  useTdsOverview: () => ({
    data: { sections: [{ id: 't1', code: '194C', name: 'Contractors', isActive: true }, { id: 't2', code: '194J', name: 'Professional fees', isActive: true }], certificates: [] },
  }),
}));
vi.mock('@/components/gst/GstinCheck', () => ({ GstinCheck: ({ gstin }: { gstin: string }) => <div data-testid="gstin-check">{gstin}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_user: unknown, permission: string) => state.granted.includes(permission) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const GSTIN = '27AAPFU0939F1ZV';

const party = (over: Partial<PartyTaxRow> = {}): PartyTaxRow => ({
  partyType: 'CUSTOMER', partyId: 'c1', partyName: 'Asha Stores', partyCode: 'C-1', taxId: GSTIN, pan: 'AAPFU0939F', tdsSection: null,
  state: 'ACTIVE', legalName: 'Asha Stores & Co', ...over,
});

const list = (items: PartyTaxRow[], over: Partial<PartyTaxList> = {}): PartyTaxList => ({
  items, meta: { page: 1, limit: 25, total: items.length, totalPages: 1 }, summary: { parties: items.length, missingGstin: 1, problems: 0 }, ...over,
});

const open = () => render(<MemoryRouter><PartyTaxIdentityPage /></MemoryRouter>);

describe('Party tax identity', () => {
  beforeEach(() => {
    updateMutate.mockReset();
    asked.length = 0;
    state.granted = ['compliance:write'];
    state.data = list([
      party(),
      party({ partyId: 'c2', partyName: 'Counter Cash', partyCode: 'C-2', taxId: null, pan: null, state: 'NONE', legalName: null }),
      party({ partyType: 'SUPPLIER', partyId: 's1', partyName: 'Mill Co', partyCode: 'S-1', taxId: null, pan: 'ABCDE1234F', state: 'NONE', legalName: null, tdsSection: { id: 't1', code: '194C', name: 'Contractors' } }),
    ]);
  });

  it('lists customers and suppliers with their GSTIN, PAN and status, and a TDS section for suppliers only', () => {
    open();
    const table = within(screen.getByTestId('party-tax'));
    expect(table.getByLabelText('GSTIN for Asha Stores')).toHaveValue(GSTIN);
    expect(table.getByLabelText('PAN for Mill Co')).toHaveValue('ABCDE1234F');
    expect(table.getByLabelText('TDS section for Mill Co')).toHaveAttribute('data-value', 't1');
    expect(table.queryByLabelText('TDS section for Asha Stores')).toBeNull();
    // A customer with no GSTIN is billed as B2C; for a supplier it is just no GSTIN.
    expect(table.getAllByText('No GSTIN: B2C')).toHaveLength(1);
    expect(table.getAllByText('No GSTIN')).toHaveLength(1);
    expect(screen.getByTestId('missing-gstin-count')).toHaveTextContent('1');
  });

  it('saves only what changed: a GSTIN typed in lower case goes up in upper case', () => {
    open();
    const save = screen.getByRole('button', { name: 'Save Counter Cash' });
    expect(save).toBeDisabled();
    changeField(screen.getByLabelText('GSTIN for Counter Cash'), { target: { value: GSTIN.toLowerCase() } });
    fireEvent.click(save);
    expect(updateMutate).toHaveBeenCalledTimes(1);
    expect(updateMutate.mock.calls[0][0]).toEqual({ row: expect.objectContaining({ partyType: 'CUSTOMER', partyId: 'c2' }), change: { taxId: GSTIN } });
  });

  it("changes a supplier's TDS section and clears it with None, without touching the GSTIN", () => {
    open();
    changeField(screen.getByLabelText('TDS section for Mill Co'), { target: { value: 't2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Mill Co' }));
    expect(updateMutate.mock.calls[0][0].change).toEqual({ tdsSectionId: 't2' });
    updateMutate.mockReset();
    changeField(screen.getByLabelText('TDS section for Mill Co'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Mill Co' }));
    expect(updateMutate.mock.calls[0][0].change).toEqual({ tdsSectionId: null });
  });

  it('clears a GSTIN with an empty field and refuses a malformed PAN', () => {
    open();
    changeField(screen.getByLabelText('GSTIN for Asha Stores'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Asha Stores' }));
    expect(updateMutate.mock.calls[0][0].change).toEqual({ taxId: null });

    changeField(screen.getByLabelText('PAN for Counter Cash'), { target: { value: 'ABC' } });
    expect(screen.getByText('5 letters, 4 digits, a letter')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Counter Cash' })).toBeDisabled();
  });

  it('asks only for parties with no GSTIN when that filter is pressed, and for suppliers when chosen', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: /No GSTIN/ }));
    expect(asked.at(-1)).toMatchObject({ filter: 'missing', page: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Suppliers' }));
    expect(asked.at(-1)).toMatchObject({ party: 'suppliers', filter: 'missing' });
  });

  it('is read-only without compliance:write', () => {
    state.granted = [];
    open();
    expect(screen.getByLabelText('GSTIN for Asha Stores')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: /^Save / })).toBeNull();
    expect(screen.queryByTestId('gstin-check')).toBeNull();
  });
});
