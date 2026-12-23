import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField, optionsOf } from '@/test/choose';
import { parseRateLines } from '@/hooks/accounting/use-exchange-rates';
import { ExchangeRatesPage } from './ExchangeRatesPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <ExchangeRatesPage />
    </MemoryRouter>,
  );

const mutates = { enter: vi.fn(), bulk: vi.fn(), remove: vi.fn(), settings: vi.fn() };
const ratesHook = vi.fn();
const perms = { post: true, close: true };
const rates = {
  baseCurrency: 'INR',
  staleRateDays: 3,
  allowStaleRates: false,
  asOf: '2026-11-15',
  latest: [
    { currency: 'EUR', rateDate: '2026-11-08', rate: '90.1', ageDays: 7, stale: true },
    { currency: 'USD', rateDate: '2026-11-15', rate: '83.3', ageDays: 0, stale: false },
  ],
  rows: [
    { id: 'r1', currency: 'USD', rateDate: '2026-11-15', rate: '83.3', source: 'MANUAL', createdAt: '2026-11-15T09:00:00.000Z' },
    { id: 'r2', currency: 'EUR', rateDate: '2026-11-08', rate: '90.1', source: 'IMPORT', createdAt: '2026-11-08T09:00:00.000Z' },
  ],
};

vi.mock('@/hooks/accounting/use-exchange-rates', async (importOriginal) => ({
  parseRateLines: (await importOriginal<typeof import('@/hooks/accounting/use-exchange-rates')>()).parseRateLines,
  useExchangeRates: (...args: unknown[]) => {
    ratesHook(...args);
    return { data: rates, isLoading: false };
  },
  useCurrencies: () => ({
    data: [
      { code: 'EUR', name: 'Euro', decimals: 2 },
      { code: 'INR', name: 'Indian Rupee', decimals: 2 },
      { code: 'USD', name: 'US Dollar', decimals: 2 },
    ],
  }),
  useEnterRate: () => ({ mutate: mutates.enter, isPending: false }),
  useBulkRates: () => ({ mutate: mutates.bulk, isPending: false }),
  useDeleteRate: () => ({ mutateAsync: async (...args: unknown[]) => mutates.remove(...args), isPending: false }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useUpdateBooksSettings: () => ({ mutate: mutates.settings, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-fx-revaluations', () => ({
  useFxRevaluations: () => ({ data: [] }),
  useFxRevaluationPreview: () => ({ data: undefined, isFetching: false, error: null }),
  usePostFxRevaluation: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelFxRevaluation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: (_u: unknown, p: string) => (p === 'accounting:post' ? perms.post : p === 'accounting:close' ? perms.close : true) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('parseRateLines', () => {
  it('reads currency, date and rate per line, in either date style', () => {
    expect(parseRateLines('usd, 2026-11-15, 83.25\n\nEUR\t15/11/2026\t90.1')).toEqual({
      rates: [
        { currency: 'USD', rateDate: '2026-11-15', rate: 83.25 },
        { currency: 'EUR', rateDate: '2026-11-15', rate: 90.1 },
      ],
      problems: [],
    });
    expect(parseRateLines('USD 2026-11-15\nGBP 2026-11-15 0')).toEqual({ rates: [], problems: ['Line 1: expected "CURRENCY DATE RATE", got "USD 2026-11-15"', 'Line 2: expected "CURRENCY DATE RATE", got "GBP 2026-11-15 0"'] });
  });
});

describe('ExchangeRatesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    perms.post = true;
    perms.close = true;
  });

  it('shows each currency’s latest rate with its age, and filters the history', () => {
    render();
    const latest = screen.getByTestId('latest-rates');
    expect(latest).toHaveTextContent('1 USD = INR 83.3');
    expect(latest).toHaveTextContent('today');
    expect(latest).toHaveTextContent('7 days old · stale');
    expect(screen.getByText(/A rate older than 3 days on a document's date is stale; a fresher rate must be entered first/)).toBeInTheDocument();
    expect(screen.getByTestId('rate-history')).toHaveTextContent('Pasted');
    changeField(screen.getByLabelText('Show currency'), { target: { value: 'USD' } });
    expect(ratesHook).toHaveBeenLastCalledWith('USD');
  });

  it('enters a rate, pastes several, deletes one, and saves the stale-rate settings', async () => {
    render();
    fireEvent.click(screen.getByRole('button', { name: 'Enter a rate' }));
    const form = screen.getByTestId('enter-rates');
    // The base currency needs no rate.
    expect(optionsOf(within(form).getByLabelText('Rate currency'))).toEqual(['Choose…', 'EUR · Euro', 'USD · US Dollar']);
    changeField(within(form).getByLabelText('Rate currency'), { target: { value: 'EUR' } });
    changeField(within(form).getByLabelText('Rate'), { target: { value: '90.45' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save rate' }));
    expect(mutates.enter).toHaveBeenCalledWith({ currency: 'EUR', rateDate: '2026-11-15', rate: 90.45 }, expect.anything());

    changeField(within(form).getByLabelText('Pasted rates'), { target: { value: 'GBP 2026-11-15 105.5\nAED 2026-11-15 22.7' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save 2 rates' }));
    expect(mutates.bulk).toHaveBeenCalledWith(
      [
        { currency: 'GBP', rateDate: '2026-11-15', rate: 105.5 },
        { currency: 'AED', rateDate: '2026-11-15', rate: 22.7 },
      ],
      expect.anything(),
    );

    fireEvent.click(within(screen.getByTestId('rate-history')).getAllByRole('button', { name: /^Delete/ })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete rate' }));
    await waitFor(() => expect(mutates.remove).toHaveBeenCalledWith({ id: 'r1' }));

    const stale = screen.getByTestId('stale-settings');
    changeField(within(stale).getByLabelText('Stale after days'), { target: { value: '7' } });
    fireEvent.click(within(stale).getByLabelText('Allow stale rates'));
    fireEvent.click(within(stale).getByRole('button', { name: 'Save' }));
    expect(mutates.settings).toHaveBeenCalledWith({ staleRateDays: 7, allowStaleRates: true }, expect.anything());
  });

  it('only shows the rates to someone who cannot enter them', () => {
    perms.post = false;
    perms.close = false;
    render();
    expect(screen.queryByTestId('enter-rates')).not.toBeInTheDocument();
    expect(screen.queryByTestId('stale-settings')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('rate-history')).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();
  });
});
