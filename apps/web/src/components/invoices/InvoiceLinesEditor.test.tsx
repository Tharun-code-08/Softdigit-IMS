import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { emptyInvoiceLine } from '@/lib/invoice-lines';
import { InvoiceLinesEditor } from './InvoiceLinesEditor';

const line = { ...emptyInvoiceLine(), description: 'Cotton T-shirts', quantity: '100', unitPrice: '2000', gstRate: '5' };

describe('InvoiceLinesEditor estimate', () => {
  it('adds GST to the estimate', () => {
    render(<InvoiceLinesEditor lines={[line]} onChange={vi.fn()} products={[]} />);
    const estimate = screen.getByTestId('invoice-estimate');
    expect(estimate).toHaveTextContent('10,000.00');
    expect(estimate).toHaveTextContent('2,10,000.00');
  });

  it('charges no GST under a letter of undertaking, and says the rate is kept (slice 9.3)', () => {
    render(<InvoiceLinesEditor lines={[line]} onChange={vi.fn()} products={[]} withoutTax />);
    const estimate = screen.getByTestId('invoice-estimate');
    expect(estimate).toHaveTextContent('None (LUT)');
    expect(estimate).not.toHaveTextContent('2,10,000.00');
    expect(screen.getByText(/each line keeps its rate for GSTR-1/)).toBeInTheDocument();
  });
});
