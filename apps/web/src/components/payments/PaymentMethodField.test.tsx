import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/api/client';
import { PaymentEntryBanner, PaymentMethodField } from './PaymentMethodField';
import { changeField, optionsOf } from '@/test/choose';

vi.mock('@/api/client', () => ({ api: { get: vi.fn() } }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => (key: string) => modules.includes(key) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (select: (s: unknown) => unknown) => select({ user: { role: 'ACCOUNTANT', permissions } }) }));
afterEach(cleanup);

let modules: string[] = [];
let permissions: string[] = [];
let last = '';

function Harness({ initial = '' }: { initial?: string }) {
  const [method, setMethod] = useState(initial);
  last = method;
  return <PaymentMethodField side="supplier-payments" value={method} onChange={setMethod} />;
}

function show(modes: unknown[], initial = '') {
  vi.mocked(api.get).mockResolvedValue({ data: { data: modes } });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Harness initial={initial} /><PaymentEntryBanner /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

const modes = [
  { id: 'm1', name: 'Cash', type: 'CASH', account: { code: '1110', name: 'Cash in hand' } },
  { id: 'm2', name: 'HDFC', type: 'BANK', account: { code: '1121', name: 'HDFC Current Account' } },
];

describe('PaymentMethodField (apps plan S15)', () => {
  it("offers the books' modes and sends the chosen mode's name", async () => {
    show(modes);
    const select = await screen.findByLabelText('Paid through');
    expect(optionsOf(select)).toContain('HDFC · 1121 HDFC Current Account');
    changeField(select, { target: { value: 'HDFC' } });
    expect(last).toBe('HDFC');
    expect(api.get).toHaveBeenCalledWith('/supplier-payments/modes-of-payment');
  });

  it('keeps an older free-text method visible and matches a mode whatever its case', async () => {
    show(modes, 'cheque');
    expect(await screen.findByLabelText('Paid through')).toHaveTextContent('cheque (not a mode of payment)');
    cleanup();
    show(modes, 'hdfc');
    expect(await screen.findByLabelText('Paid through')).toHaveAttribute('data-value', 'HDFC');
  });

  it('stays free text before the books are active', async () => {
    const user = show([]);
    const input = await screen.findByLabelText('Method');
    await user.type(input, 'UPI');
    expect(last).toBe('UPI');
  });

  it('points to Payment entry only for those who can post with Accounting on', async () => {
    modules = ['accounting'];
    permissions = ['accounting:post'];
    show([]);
    expect(await screen.findByRole('link', { name: 'Use Payment entry' })).toHaveAttribute('href', '/accounting/payment-entries/new');
    cleanup();
    permissions = ['accounting:read'];
    show([]);
    expect(screen.queryByTestId('payment-entry-banner')).toBeNull();
  });
});
