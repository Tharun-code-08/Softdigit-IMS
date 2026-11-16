import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EwayBillFromInvoice } from './EwayBillFromInvoice';

const mutate = vi.fn();

vi.mock('@/hooks/use-invoices', () => ({
  useInvoices: () => ({
    isLoading: false,
    data: [
      { id: 'i-1', invoiceNumber: 'INV-00005', status: 'ISSUED', invoiceDate: '2026-11-14', totalValue: 1050, customer: { customerName: 'Chennai Buyer' } },
      { id: 'i-2', invoiceNumber: 'INV-00006', status: 'VOID', invoiceDate: '2026-11-14', totalValue: 10, customer: { customerName: 'Acme' } },
      { id: 'i-3', invoiceNumber: 'INV-00007', status: 'PAID', invoiceDate: '2026-11-14', totalValue: 10 },
    ],
  }),
}));
vi.mock('@/hooks/use-eway-bills', () => ({ useCreateEwayBillFromInvoice: () => ({ mutate, isPending: false }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('EwayBillFromInvoice', () => {
  beforeEach(() => vi.clearAllMocks());

  it('offers issued invoices and makes the draft from the one chosen', () => {
    render(<EwayBillFromInvoice onCreated={vi.fn()} />);
    const select = screen.getByLabelText('Invoice for the e-way bill');
    // Void invoices are not offered.
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', 'INV-00005 · Chennai Buyer', 'INV-00007']);
    const button = screen.getByRole('button', { name: 'Make the draft' });
    expect(button).toBeDisabled();
    fireEvent.change(select, { target: { value: 'i-1' } });
    fireEvent.change(screen.getByLabelText("Vehicle number for the invoice's e-way bill"), { target: { value: 'ka01ab1234' } });
    fireEvent.change(screen.getByLabelText("Distance for the invoice's e-way bill"), { target: { value: '350' } });
    fireEvent.click(button);
    expect(mutate).toHaveBeenCalledWith({ invoiceId: 'i-1', transportMode: 'ROAD', vehicleNumber: 'KA01AB1234', distanceKm: 350 }, expect.anything());
  });
});
