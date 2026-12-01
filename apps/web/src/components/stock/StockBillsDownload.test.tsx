import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StockBillsDownload } from './StockBillsDownload';

const get = vi.fn();
const downloadCsv = vi.fn();
vi.mock('@/api/client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));
vi.mock('@/lib/export-gate', () => ({ checkExportAllowed: () => true }));
vi.mock('@/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/csv')>()),
  downloadCsv: (...args: unknown[]) => downloadCsv(...args),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));

function openAndSetRange() {
  fireEvent.click(screen.getByRole('button', { name: 'Download bills' }));
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-01' } });
  fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-30' } });
}

describe('StockBillsDownload', () => {
  beforeEach(() => {
    get.mockReset();
    downloadCsv.mockReset();
  });

  it('downloads the sold items for the chosen dates and plant', async () => {
    get.mockResolvedValue({ data: { data: [{ invoice_number: 'INV-1', invoice_date: '2026-11-10', customer: 'Acme', status: 'PAID', product_code: 'P1', item: 'Bolt', quantity: 2, uom: 'pcs', unit_price: 50, discount: 0, taxable_value: 100, tax: 18, line_total: 118 }] } });
    render(<StockBillsDownload shopId="shop-1" />);
    openAndSetRange();
    fireEvent.click(screen.getByRole('button', { name: /Download CSV/ }));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalled());
    const [url, options] = get.mock.calls[0];
    expect(url).toBe('/reports/sold-items');
    expect(options.params.shop_id).toBe('shop-1');
    expect(new Date(options.params.date_from).getTime()).toBe(new Date('2026-11-01T00:00:00').getTime());
    expect(new Date(options.params.date_to).getTime()).toBe(new Date('2026-11-30T23:59:59.999').getTime());
    const [filename, csv] = downloadCsv.mock.calls[0];
    expect(filename).toBe('sold-items-2026-11-01-to-2026-11-30.csv');
    expect(csv).toContain('Invoice no.');
    expect(csv).toContain('INV-1');
  });

  it('downloads every stock movement when All items is chosen', async () => {
    get.mockResolvedValue({ data: { data: [{ transaction_date: '2026-11-05', transaction_type: 'GR', reference_number: 'GR-1', product_code: 'P1', description: 'Bolt', in_qty: 10, out_qty: 0, balance_qty: 10 }] } });
    render(<StockBillsDownload />);
    openAndSetRange();
    fireEvent.click(screen.getByRole('radio', { name: /All items/ }));
    fireEvent.click(screen.getByRole('button', { name: /Download CSV/ }));
    await waitFor(() => expect(downloadCsv).toHaveBeenCalled());
    expect(get.mock.calls[0][0]).toBe('/reports/stock-ledger');
    expect(get.mock.calls[0][1].params.shop_id).toBeUndefined();
    expect(downloadCsv.mock.calls[0][0]).toBe('all-items-2026-11-01-to-2026-11-30.csv');
  });

  it('will not download when the start date is after the end date', () => {
    render(<StockBillsDownload />);
    fireEvent.click(screen.getByRole('button', { name: 'Download bills' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-10' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-01' } });
    expect(screen.getByText('The start date is after the end date.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download CSV/ })).toBeDisabled();
  });
});
