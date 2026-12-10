import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { BillingContactCard, EmailLookCard } from './EmailLookCard';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), put: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(cleanup);

const wrap = (node: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>
);

describe('EmailLookCard', () => {
  it('shows the chosen values and reports each change', async () => {
    const onChange = vi.fn();
    render(<EmailLookCard value={{ replyTo: 'a@x.test', displayName: 'Acme', signature: 'Thanks' }} onChange={onChange} />);
    expect(screen.getByLabelText(/Name shown before/)).toHaveValue('Acme');
    await userEvent.setup().type(screen.getByLabelText('Reply-To address'), 'm');
    expect(onChange).toHaveBeenLastCalledWith({ replyTo: 'a@x.testm', displayName: 'Acme', signature: 'Thanks' });
    expect(screen.getByText('6/1000')).toBeInTheDocument();
  });
});

describe('BillingContactCard', () => {
  it('loads the contact, saves a changed one and clears it', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { data: { email: 'accounts@acme.test' } } });
    vi.mocked(api.put).mockResolvedValue({ data: { data: { email: 'new@acme.test' } } });
    render(wrap(<BillingContactCard />));
    const input = await screen.findByDisplayValue('accounts@acme.test');
    const save = screen.getByRole('button', { name: 'Save contact' });
    expect(save).toBeDisabled();
    const user = userEvent.setup();
    await user.clear(input);
    await user.type(input, 'new@acme.test');
    await user.click(save);
    await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/billing/contact', { email: 'new@acme.test' }));
    await user.clear(screen.getByLabelText('Billing email'));
    await user.click(screen.getByRole('button', { name: 'Save contact' }));
    await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/billing/contact', { email: null }));
  });
});
