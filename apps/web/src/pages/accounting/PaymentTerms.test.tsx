import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { changeField } from '@/test/choose';
import { describeTerms, type PaymentTerms } from '@/hooks/accounting/use-payment-terms';
import { ModesOfPaymentPage } from './ModesOfPaymentPage';
import { PaymentTermsPage } from './PaymentTermsPage';

const saveTerms = vi.fn();
const assignTerms = vi.fn();
const saveMode = vi.fn();
const updateSettings = vi.fn();
const net30: PaymentTerms = { id: 't-30', name: 'Net 30', isActive: true, items: [{ id: 'i', lineNo: 1, description: null, portionPercent: '100.0000', dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 30 }] };
const split: PaymentTerms = {
  id: 't-split',
  name: '50% advance, 50% in 30 days',
  isActive: true,
  items: [
    { id: 'a', lineNo: 1, description: 'Advance', portionPercent: '50.0000', dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 0 },
    { id: 'b', lineNo: 2, description: 'Balance', portionPercent: '50.0000', dueBasis: 'DAYS_AFTER_MONTH_END', creditDays: 30 },
  ],
};

vi.mock('@/hooks/accounting/use-payment-terms', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-payment-terms')>()),
  usePaymentTerms: () => ({ isLoading: false, isError: false, data: [net30, split] }),
  useAddDefaultTerms: () => ({ mutate: vi.fn(), isPending: false }),
  useSaveTerms: () => ({ mutate: saveTerms, isPending: false }),
  useTermsAssignments: () => ({ data: [{ partyType: 'CUSTOMER', partyId: 'c-1', partyName: 'Ravi Stores', template: { id: 't-30', name: 'Net 30' } }] }),
  useAssignTerms: () => ({ mutate: assignTerms, isPending: false }),
  useModesOfPayment: () => ({ isLoading: false, isError: false, data: [{ id: 'm-1', name: 'Cash', type: 'CASH', accountId: 'cash', isActive: true, account: { id: 'cash', code: '1131', name: 'Cash' } }] }),
  useSaveMode: () => ({ mutate: saveMode, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', () => ({
  accountingKeys: { all: ['accounting'] },
  useAccountingStatus: () => ({ data: { defaultCustomerTermsId: null, defaultSupplierTermsId: 't-30' } }),
  useUpdateBooksSettings: () => ({ mutate: updateSettings, isPending: false }),
  useGlAccounts: () => ({ data: [{ id: 'bank-2', code: '1122', name: 'UPI Clearing', accountType: 'BANK', isGroup: false, isActive: true }] }),
}));
vi.mock('@/hooks/use-customers', () => ({ useCustomers: () => ({ data: [{ id: 'c-2', customerName: 'Green Leaf' }] }) }));
vi.mock('@/hooks/use-suppliers', () => ({ useSuppliers: () => ({ data: [] }) }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderIn = (ui: ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('describeTerms', () => {
  it('summarises the instalments', () => {
    expect(describeTerms(split.items)).toBe('50% on the document date, 50% 30 days after month end');
  });
});

describe('PaymentTermsPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists the terms and adds new terms whose portions add up to 100%', () => {
    renderIn(<PaymentTermsPage />);
    expect(within(screen.getByTestId('terms-table')).getByText('100% 30 days after the document')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New terms' }));
    changeField(screen.getByLabelText('Terms name'), { target: { value: 'Net 60' } });
    changeField(screen.getByLabelText('Line 1 days'), { target: { value: '60' } });
    changeField(screen.getByLabelText('Line 1 portion'), { target: { value: '90' } });
    expect(screen.getByTestId('terms-total')).toHaveTextContent('they must add up to 100%');
    expect(screen.getByRole('button', { name: 'Save terms' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Add instalment' }));
    expect(screen.getByLabelText('Line 2 portion')).toHaveValue('10');
    fireEvent.click(screen.getByRole('button', { name: 'Save terms' }));
    expect(saveTerms).toHaveBeenCalledWith(
      {
        id: undefined,
        input: {
          name: 'Net 60',
          isActive: true,
          items: [
            { description: undefined, portionPercent: 90, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 60 },
            { description: undefined, portionPercent: 10, dueBasis: 'DAYS_AFTER_DOCUMENT', creditDays: 30 },
          ],
        },
      },
      expect.anything(),
    );
  });

  it('sets company defaults and a customer default, and removes one', () => {
    renderIn(<PaymentTermsPage />);
    changeField(screen.getByLabelText('Invoices to customers'), { target: { value: 't-split' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect(updateSettings).toHaveBeenCalledWith({ defaultCustomerTermsId: 't-split', defaultSupplierTermsId: 't-30' }, expect.anything());

    changeField(screen.getByLabelText('Party'), { target: { value: 'c-2' } });
    changeField(screen.getByLabelText('Terms for the party'), { target: { value: 't-30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set default' }));
    expect(assignTerms).toHaveBeenCalledWith({ partyType: 'CUSTOMER', partyId: 'c-2', paymentTermsTemplateId: 't-30' }, expect.anything());

    fireEvent.click(within(screen.getByTestId('terms-assignments')).getByRole('button', { name: /^Remove/ }));
    expect(assignTerms).toHaveBeenLastCalledWith({ partyType: 'CUSTOMER', partyId: 'c-1', paymentTermsTemplateId: null }, expect.anything());
  });
});

describe('ModesOfPaymentPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('adds a mode of payment with its account', () => {
    renderIn(<ModesOfPaymentPage />);
    expect(within(screen.getByTestId('modes-table')).getByText('1131 Cash')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New mode' }));
    changeField(screen.getByLabelText('Mode name'), { target: { value: 'UPI' } });
    changeField(screen.getByLabelText('Mode account'), { target: { value: 'bank-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(saveMode).toHaveBeenCalledWith({ id: undefined, input: { name: 'UPI', type: 'BANK', accountId: 'bank-2', isActive: true } }, expect.anything());
  });
});
