import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BooksReadiness } from './BooksReadiness';
import { nextChildCode, type GlAccount } from '@/hooks/accounting/use-accounting-status';

const readinessResult = vi.fn();
const activateMutate = vi.fn(async () => ({ booksStartDate: '2026-12-13' }));
const updateMutate = vi.fn(async () => ({}));
const createMutate = vi.fn(async () => ({ name: 'HDFC Current' }));
const group = { id: 'g-bank', code: '1120', name: 'Bank Accounts', parentId: 'g', rootType: 'ASSET', accountType: 'BANK', isGroup: true, isFrozen: false, isActive: true, templateKey: 'bank_accounts' };

vi.mock('@/hooks/accounting/use-accounting-status', async (importActual) => ({
  ...(await importActual<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useBooksReadiness: () => readinessResult(),
  useActivateBooks: () => ({ mutateAsync: activateMutate, isPending: false }),
  useUpdateBooksSettings: () => ({ mutateAsync: updateMutate, isPending: false }),
  useCreateGlAccount: () => ({ mutateAsync: createMutate, isPending: false }),
  useGlAccounts: () => ({ data: [group] }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const check = (key: string, severity: 'BLOCKER' | 'WARNING', ok: boolean, title = key) => ({ key, severity, ok, title, detail: `${title} detail` });

function renderIt(canAdminister = true) {
  return render(
    <MemoryRouter>
      <BooksReadiness canAdminister={canAdminister} />
    </MemoryRouter>,
  );
}

describe('BooksReadiness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists what is missing, offers the fixes inline, and keeps Activate off until the blockers pass', () => {
    readinessResult.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        books: 'SETTING_UP',
        canActivate: false,
        checks: [check('pan', 'BLOCKER', false, 'Company PAN'), check('bank_account', 'BLOCKER', false, 'Bank account'), check('default_accounts', 'BLOCKER', true), check('opening_balances', 'WARNING', false)],
      },
    });
    renderIt();
    expect(screen.getByTestId('readiness-summary')).toHaveTextContent('2 of 3 required items need fixing; 1 piece of advice.');
    expect(screen.getByRole('button', { name: 'Activate books' })).toBeDisabled();

    const save = screen.getByRole('button', { name: 'Save PAN' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Company PAN'), { target: { value: 'aaacw1234k' } });
    fireEvent.click(save);
    expect(updateMutate).toHaveBeenCalledWith({ pan: 'AAACW1234K' });

    fireEvent.change(screen.getByLabelText('Bank account name'), { target: { value: 'HDFC Current' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add bank account' }));
    expect(createMutate).toHaveBeenCalledWith({ parentId: 'g-bank', code: '1121', name: 'HDFC Current', accountType: 'BANK' });

    expect(within(screen.getByTestId('readiness-opening_balances')).getByRole('link', { name: 'Open opening balances' })).toHaveAttribute('href', '/accounting/opening-balances');
  });

  it('activates after confirmation once every blocker passes', async () => {
    readinessResult.mockReturnValue({ isLoading: false, isError: false, data: { books: 'SETTING_UP', canActivate: true, checks: [check('pan', 'BLOCKER', true)] } });
    renderIt();
    expect(screen.getByTestId('readiness-summary')).toHaveTextContent('Everything required is in place.');
    const button = screen.getByRole('button', { name: 'Activate books' });
    fireEvent.click(button);
    expect(await screen.findByText(/nothing can be posted with an earlier date/)).toBeInTheDocument();
    expect(screen.getByText(/cannot be\s+undone/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Activate' })).not.toBeInTheDocument());
    expect(activateMutate).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: 'Activate' }));
    await waitFor(() => expect(activateMutate).toHaveBeenCalledTimes(1));
  });

  it('lists the missing opening balances and needs them accepted before activating', async () => {
    const opening = {
      ...check('opening_balances', 'WARNING', false, 'Opening balances posted'),
      gaps: [
        { key: 'STOCK', expected: '155695.00', inBooks: '0.00' },
        { key: 'CASH_AND_BANK', expected: null, inBooks: null },
      ],
    };
    readinessResult.mockReturnValue({ isLoading: false, isError: false, data: { books: 'SETTING_UP', canActivate: true, checks: [opening] } });
    renderIt();
    expect(within(screen.getByTestId('readiness-opening_balances')).getByText(/1,55,695 in Inventory/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Activate books' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/no opening balance entered/)).toBeInTheDocument();
    const activate = within(dialog).getByRole('button', { name: 'Activate' });
    expect(activate).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(activate);
    await waitFor(() => expect(activateMutate).toHaveBeenCalledTimes(1));
  });

  it('shows the checklist without fixes or Activate to someone who cannot administer the books', () => {
    readinessResult.mockReturnValue({ isLoading: false, isError: false, data: { books: 'SETTING_UP', canActivate: true, checks: [check('pan', 'BLOCKER', false)] } });
    renderIt(false);
    expect(screen.queryByRole('button', { name: 'Activate books' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Company PAN')).not.toBeInTheDocument();
  });

  it('picks the next free code under a group', () => {
    const accounts = [group, { ...group, id: 'a', code: '1121', parentId: 'g-bank', isGroup: false }, { ...group, id: 'b', code: '1122', parentId: 'g-bank', isGroup: false }] as GlAccount[];
    expect(nextChildCode(accounts, group as GlAccount)).toBe('1123');
    expect(nextChildCode([group as GlAccount], group as GlAccount)).toBe('1121');
  });
});
