import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CustomerSearchSelect } from './CustomerSearchSelect';

const createCustomer = vi.fn();
let found: Array<{ id: string; customerName: string; customerCode: string }> = [];
vi.mock('@/hooks/use-customers', () => ({
  useCustomer: () => ({ data: undefined }),
  useCustomerSearch: () => ({ data: found, isFetching: false }),
  useCreateCustomer: () => ({ mutateAsync: createCustomer, isPending: false }),
}));
vi.mock('@/hooks/use-debounced-value', () => ({ useDebouncedValue: (v: unknown) => v }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('CustomerSearchSelect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    found = [{ id: 'c1', customerName: 'Ravi Stores', customerCode: 'C-1' }];
    createCustomer.mockResolvedValue({ id: 'c-new', customerName: 'Meena Traders', customerCode: 'C-2' });
  });

  it('adds a typed name as a new customer and selects it', async () => {
    const onValueChange = vi.fn();
    render(<CustomerSearchSelect id="so-customer" value="" onValueChange={onValueChange} allowCreate createShopId="shop-1" />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Meena Traders' } });
    fireEvent.click(screen.getByRole('button', { name: /Add “Meena Traders” as a new customer/ }));
    await waitFor(() => expect(onValueChange).toHaveBeenCalledWith('c-new', expect.objectContaining({ customerName: 'Meena Traders' })));
    expect(createCustomer).toHaveBeenCalledWith({ customerName: 'Meena Traders', shopId: 'shop-1' });
  });

  it('adds the typed name with Enter', async () => {
    const onValueChange = vi.fn();
    render(<CustomerSearchSelect value="" onValueChange={onValueChange} allowCreate />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Meena Traders' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onValueChange).toHaveBeenCalledWith('c-new', expect.anything()));
  });

  it('does not offer to add a name a customer already has', () => {
    render(<CustomerSearchSelect value="" onValueChange={vi.fn()} allowCreate />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ravi stores' } });
    expect(screen.queryByRole('button', { name: /as a new customer/ })).not.toBeInTheDocument();
  });

  it('only offers to add when allowed', () => {
    render(<CustomerSearchSelect value="" onValueChange={vi.fn()} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Meena Traders' } });
    expect(screen.queryByRole('button', { name: /as a new customer/ })).not.toBeInTheDocument();
  });
});
