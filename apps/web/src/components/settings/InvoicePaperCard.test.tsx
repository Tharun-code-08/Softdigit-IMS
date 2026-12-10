import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { api } from '@/api/client';
import { InvoicePaperCard } from './InvoicePaperCard';
import { DocumentDetailActions } from '@/components/shared/DocumentDetailActions';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock('@/hooks/use-document-email-history', () => ({ useDocumentEmailHistory: () => ({ data: undefined, isLoading: false }) }));
afterEach(() => {
  cleanup();
  vi.mocked(api.get).mockReset();
  vi.mocked(api.put).mockReset();
});

const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
const setting = (value: string | null) =>
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url.startsWith('/company-settings/')) {
      if (value === null) throw Object.assign(new Error('not found'), { response: { status: 404 } });
      return { data: { data: { key: 'documents.invoicePaperSize', value } } };
    }
    return { data: new Blob(['%PDF-1.4'], { type: 'application/pdf' }), status: 200, headers: { 'content-disposition': 'attachment; filename="INV-1.pdf"' } };
  });

describe('Invoice paper size', () => {
  it('is half A4 until the company switches it, and saves the switch', async () => {
    setting(null);
    vi.mocked(api.put).mockResolvedValue({ data: {} });
    wrap(<InvoicePaperCard />);
    const half = screen.getByRole('radio', { name: /Half A4/ });
    await waitFor(() => expect(half).toHaveAttribute('aria-checked', 'true'));
    await userEvent.setup().click(screen.getByRole('radio', { name: /Full A4/ }));
    expect(api.put).toHaveBeenCalledWith('/company-settings/documents.invoicePaperSize', { value: 'A4' });
  });

  it("downloads an invoice on the company's paper, or the size picked for this PDF", async () => {
    setting('A4');
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    wrap(<DocumentDetailActions kind="invoice" id="inv-1" showHistory={false} canSend={false} />);
    await waitFor(() => expect(screen.getByRole('radio', { name: /Full A4/ })).toHaveAttribute('aria-checked', 'true'));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Download PDF/ }));
    // No size asked for: the server prints on the company's paper.
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/documents/invoice/inv-1/pdf', { responseType: 'blob' }));
    await user.click(screen.getByRole('radio', { name: /Half A4/ }));
    await user.click(screen.getByRole('button', { name: /Download PDF/ }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/documents/invoice/inv-1/pdf', { responseType: 'blob', params: { paper: 'half-a4' } }));
  });

  it('offers no paper choice on documents that are not invoices', () => {
    setting(null);
    wrap(<DocumentDetailActions kind="payment" id="p-1" showHistory={false} canSend={false} />);
    expect(screen.queryByRole('radiogroup', { name: /Paper size/ })).not.toBeInTheDocument();
  });
});
