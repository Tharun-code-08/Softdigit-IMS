import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BankGuaranteesPage } from './BankGuaranteesPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <BankGuaranteesPage />
    </MemoryRouter>,
  );

const mutates = { create: vi.fn(), update: vi.fn(), close: vi.fn() };
const registerHook = vi.fn();
const guarantee = (g: Record<string, unknown>) => ({
  bankAccountId: null,
  bankAccount: null,
  branch: null,
  partyType: null,
  partyId: null,
  partyName: null,
  purpose: null,
  claimExpiryDate: null,
  marginMoney: '0.00',
  charges: '0.00',
  fixedDepositNumber: null,
  status: 'ACTIVE',
  closedOn: null,
  notes: null,
  ...g,
});
const register = {
  asOf: '2026-11-15',
  rows: [
    guarantee({ id: 'g-sbi', kind: 'RECEIVED', guaranteeNumber: 'SBI/BG/778', bankName: 'State Bank of India', beneficiary: 'Welsolved Retail', partyType: 'SUPPLIER', partyId: 's-1', partyName: 'Sharma Civil', amount: '100000.00', issueDate: '2025-10-11', expiryDate: '2026-11-14', claimExpiryDate: '2026-12-14', state: 'CLAIM_PERIOD', daysToExpiry: -1 }),
    guarantee({ id: 'g-hdfc', kind: 'GIVEN', guaranteeNumber: 'BG/26/001', bankAccountId: 'b-hdfc', bankAccount: { id: 'b-hdfc', bankName: 'HDFC Bank', accountNumber: '50200012345678' }, bankName: 'HDFC Bank', beneficiary: 'Acme Traders', purpose: 'Performance guarantee', amount: '500000.00', marginMoney: '50000.00', issueDate: '2026-11-15', expiryDate: '2026-12-05', state: 'EXPIRING', daysToExpiry: 20 }),
  ],
  summary: {
    given: { active: 1, activeAmount: '500000.00', expiring: 1, lapsed: 0, marginMoney: '50000.00' },
    received: { active: 1, activeAmount: '100000.00', expiring: 0, lapsed: 1, marginMoney: '0.00' },
  },
};

vi.mock('@/hooks/accounting/use-bank-guarantees', () => ({
  useBankGuarantees: (...args: unknown[]) => {
    registerHook(...args);
    return { data: register, isLoading: false };
  },
  useCreateBankGuarantee: () => ({ mutate: mutates.create, isPending: false }),
  useUpdateBankGuarantee: () => ({ mutate: mutates.update, isPending: false }),
  useCloseBankGuarantee: () => ({ mutate: mutates.close, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-banking', () => ({
  useBankAccounts: () => ({ data: [{ id: 'b-hdfc', bankName: 'HDFC Bank', accountNumber: '50200012345678' }] }),
}));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [{ id: 'c-1', customerName: 'Acme Traders' }] }) }));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [{ id: 's-1', supplierName: 'Sharma Civil' }] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('BankGuaranteesPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sums guarantees given and received, shows where each stands, and filters', () => {
    render();
    const summary = screen.getByTestId('guarantee-summary');
    expect(summary).toHaveTextContent('Given₹5,00,0001 active guarantee · 1 expiring within 30 days · margin money 50,000.00');
    expect(summary).toHaveTextContent('Received₹1,00,0001 active guarantee · 1 expired, not yet released');
    expect(screen.getByTestId('guarantee-g-hdfc')).toHaveTextContent('Expires in 20 days');
    expect(screen.getByTestId('guarantee-g-hdfc')).toHaveTextContent('Performance guarantee');
    expect(screen.getByTestId('guarantee-g-sbi')).toHaveTextContent('Expired; claims until 14 Dec 2026');
    expect(registerHook).toHaveBeenCalledWith({ status: 'ACTIVE' });
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'GIVEN' } });
    fireEvent.click(screen.getByLabelText('Expiring within 30 days'));
    expect(registerHook).toHaveBeenLastCalledWith({ status: 'ACTIVE', kind: 'GIVEN', expiringWithinDays: 30 });
  });

  it('records a guarantee given for a customer, in their favour', () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'Record a guarantee' }));
    const form = screen.getByTestId('guarantee-form');
    fireEvent.change(within(form).getByLabelText('Guarantee number'), { target: { value: 'BG/26/002' } });
    fireEvent.change(within(form).getByLabelText('Guarantee bank account'), { target: { value: 'b-hdfc' } });
    fireEvent.change(within(form).getByLabelText('Party kind'), { target: { value: 'CUSTOMER' } });
    fireEvent.change(within(form).getByLabelText('Party'), { target: { value: 'c-1' } });
    expect(within(form).getByLabelText('Beneficiary')).toHaveValue('Acme Traders');
    fireEvent.change(within(form).getByLabelText('Guarantee amount'), { target: { value: '250000' } });
    fireEvent.change(within(form).getByLabelText('Issued on'), { target: { value: '2026-11-15' } });
    fireEvent.change(within(form).getByLabelText('Expires on'), { target: { value: '2026-11-01' } });
    const save = within(form).getByRole('button', { name: 'Record guarantee' });
    expect(form).toHaveTextContent('It expires before it is issued.');
    expect(save).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Expires on'), { target: { value: '2027-11-14' } });
    fireEvent.change(within(form).getByLabelText('Margin money'), { target: { value: '25000' } });
    fireEvent.click(save);
    expect(mutates.create).toHaveBeenCalledWith(
      {
        kind: 'GIVEN',
        guaranteeNumber: 'BG/26/002',
        bankAccountId: 'b-hdfc',
        partyType: 'CUSTOMER',
        partyId: 'c-1',
        beneficiary: 'Acme Traders',
        amount: 250000,
        issueDate: '2026-11-15',
        expiryDate: '2027-11-14',
        claimExpiryDate: null,
        marginMoney: 25000,
        charges: 0,
      },
      expect.anything(),
    );
  });

  it('releases and extends an active guarantee', async () => {
    render();
    fireEvent.click(within(screen.getByTestId('guarantee-g-sbi')).getByRole('button', { name: 'Release' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Release guarantee' }));
    await waitFor(() => expect(mutates.close).toHaveBeenCalledWith({ id: 'g-sbi', action: 'release' }, expect.anything()));
    fireEvent.click(within(screen.getByTestId('guarantee-g-hdfc')).getByRole('button', { name: 'Edit' }));
    const form = screen.getByTestId('guarantee-form');
    expect(within(form).getByLabelText('Guarantee kind')).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Expires on'), { target: { value: '2027-06-30' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save guarantee' }));
    expect(mutates.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'g-hdfc', guaranteeNumber: 'BG/26/001', expiryDate: '2027-06-30', bankAccountId: 'b-hdfc', bankName: 'HDFC Bank' }), expect.anything());
  });
});
