import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { SerialPicker } from './SerialPicker';

const queries: unknown[] = [];
vi.mock('@/hooks/use-serial-numbers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-serial-numbers')>()),
  useSerialNumbers: (filters: unknown, enabled: boolean) => {
    queries.push({ filters, enabled });
    return { data: enabled ? [{ id: 'a', serial: 'SN-A' }, { id: 'b', serial: 'SN-B' }] : undefined };
  },
}));

function Harness({ showStock, quantity = 2 }: { showStock?: boolean; quantity?: number }) {
  const [value, setValue] = useState<string[]>([]);
  return (
    <>
      <SerialPicker productId="p1" shopId="s1" quantity={quantity} value={value} onChange={setValue} label="Serials" showStock={showStock} />
      <output data-testid="value">{value.join('|')}</output>
    </>
  );
}

describe('SerialPicker (B3.7b–d)', () => {
  it('picks and unpicks serials in stock at the shop, and counts them against the quantity', () => {
    render(<Harness />);
    expect(queries.at(-1)).toEqual({ filters: { productId: 'p1', shopId: 's1', status: 'IN_STOCK' }, enabled: true });
    fireEvent.click(screen.getByRole('button', { name: 'SN-B' }));
    fireEvent.click(screen.getByRole('button', { name: 'SN-A' }));
    expect(screen.getByTestId('value')).toHaveTextContent('SN-B|SN-A');
    expect(screen.getByText('2 of 2 chosen')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'SN-B' }));
    expect(screen.getByTestId('value')).toHaveTextContent('SN-A');
    expect(screen.getByRole('button', { name: 'SN-A' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('takes typed serials, one per line or comma separated', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Serials'), { target: { value: 'X-1\nX-2, X-3' } });
    expect(screen.getByTestId('value')).toHaveTextContent('X-1|X-2|X-3');
    expect(screen.getByText('3 of 2 chosen')).toBeInTheDocument();
  });

  it('shows no stock for serials found in a count', () => {
    render(<Harness showStock={false} quantity={1} />);
    expect(queries.at(-1)).toMatchObject({ enabled: false });
    expect(screen.queryByRole('button', { name: 'SN-A' })).toBeNull();
    expect(screen.queryByText(/No serials of this product/)).toBeNull();
  });

  it('keeps a new line while typing, so the next serial goes on its own line (as a scanner types them)', () => {
    render(<Harness />);
    const box = screen.getByLabelText('Serials') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'X-1\n' } });
    expect(box.value).toBe('X-1\n');
    expect(screen.getByTestId('value')).toHaveTextContent('X-1');
    fireEvent.change(box, { target: { value: 'X-1\nX-2' } });
    expect(screen.getByTestId('value')).toHaveTextContent('X-1|X-2');
    // A chip still rewrites the box.
    fireEvent.click(screen.getByRole('button', { name: 'SN-A' }));
    expect(box.value).toBe('X-1\nX-2\nSN-A');
  });
});
