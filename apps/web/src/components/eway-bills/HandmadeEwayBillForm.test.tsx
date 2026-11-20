import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { HandmadeEwayBillForm } from './HandmadeEwayBillForm';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/store/authStore', () => {
  const state = { user: { id: 'u1', companyId: 'co-1', role: 'OWNER', shopId: 's1', permissions: [] } };
  return { useAuthStore: Object.assign((select: (s: unknown) => unknown) => select(state), { getState: () => state }) };
});
vi.mock('@/components/eway-bills/EwayBillFromInvoice', () => ({ EwayBillFromInvoice: () => null }));
vi.mock('@/components/shared', () => ({
  CreatePageLayout: ({ children, actionBar }: { children: React.ReactNode; actionBar: React.ReactNode }) => <div>{children}{actionBar}</div>,
}));
afterEach(cleanup);

const dispatch = { shopId: 's1', fromGstin: '29ABCDE1234F1Z5', fromStateCode: '29', fromName: 'Demo Traders Pvt Ltd', fromAddress1: '12 MG Road', fromPlace: 'Bengaluru', fromPincode: '560001' };

function show() {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url === '/eway-bills/dispatch-from') return { data: { data: dispatch } };
    return { data: { data: [] } };
  });
  vi.mocked(api.post).mockResolvedValue({ data: { data: { id: 'e1' } } });
  const onCreated = vi.fn();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><HandmadeEwayBillForm invoicesUsable={false} onCreated={onCreated} onCancel={vi.fn()} /></MemoryRouter></QueryClientProvider>);
  return { user: userEvent.setup(), onCreated };
}

describe('HandmadeEwayBillForm (go-live gate 2)', () => {
  it("prefills the sender from the shop's GST registration", async () => {
    show();
    expect(await screen.findByDisplayValue('29ABCDE1234F1Z5')).toBeInTheDocument();
    expect(screen.getByLabelText('PIN code', { selector: '#eway-from-pincode' })).toHaveValue('560001');
    expect(screen.getByDisplayValue('Demo Traders Pvt Ltd')).toBeInTheDocument();
  });

  it('shows what is missing instead of doing nothing', async () => {
    const { user } = show();
    await screen.findByDisplayValue('29ABCDE1234F1Z5');
    await user.type(screen.getByLabelText('Line 1 product'), 'Rice');
    await user.click(screen.getByRole('button', { name: 'Create draft' }));
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('Enter the document number')).toBeInTheDocument();
    expect(within(alert).getByText("Enter the receiver's PIN code")).toBeInTheDocument();
    expect(within(alert).getByText(/Line 1 needs HSN code/)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('fills the receiver state from the GSTIN and the total from taxable and GST, then saves', async () => {
    const { user, onCreated } = show();
    await screen.findByDisplayValue('29ABCDE1234F1Z5');
    await user.type(screen.getByLabelText('Document number'), 'HM-1');
    await user.type(screen.getByLabelText('Name', { selector: '#eway-to-name' }), 'Asha Stores');
    await user.type(screen.getByLabelText('GSTIN', { selector: '#eway-to-gstin' }), '27XYZAB5678G2Z1');
    expect(screen.getByLabelText('State', { selector: '#eway-to-state' })).toHaveValue('27');
    await user.type(screen.getByLabelText('PIN code', { selector: '#eway-to-pincode' }), '400001');
    await user.type(screen.getByLabelText('Line 1 product'), 'Rice');
    await user.type(screen.getByLabelText('Line 1 HSN'), '1006');
    await user.type(screen.getByLabelText('Line 1 quantity'), '2');
    await user.type(screen.getByLabelText('Line 1 taxable value'), '1000');
    await user.type(screen.getByLabelText('Line 1 GST rate'), '5');
    expect(screen.getByLabelText('Line 1 total')).toHaveValue(1050);
    await user.click(screen.getByRole('button', { name: 'Create draft' }));
    expect(api.post).toHaveBeenCalledWith('/eway-bills', expect.objectContaining({ fromGstin: '29ABCDE1234F1Z5', fromPincode: '560001', fromStateCode: '29', toStateCode: '27', toPincode: '400001' }));
    expect(onCreated).toHaveBeenCalled();
  });
});
