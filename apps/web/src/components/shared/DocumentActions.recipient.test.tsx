import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { DocumentDetailActions } from './DocumentDetailActions';
import { DocumentRowActions } from './DocumentRowActions';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
// The detail view's side data is not under test here.
vi.mock('@/hooks/use-invoice-paper', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/hooks/use-invoice-paper')>()), useInvoicePaperSize: () => 'A4' as const }));
vi.mock('@/hooks/use-document-email-history', () => ({ useDocumentEmailHistory: () => ({ data: undefined, isLoading: false }) }));
afterEach(cleanup);

const refusal = (code: string, message: string) => Object.assign(new Error('Request failed'), { response: { status: 400, data: { success: false, error: { code, message } } } });
const emptyDraft = {
  to: '',
  cc: [],
  bcc: [],
  subject: 'Invoice INV-1 from Acme',
  text: 'Dear Buyer',
  html: '<p>Dear Buyer</p>',
  documentNumber: 'INV-1',
  suggestions: [],
  sender: { mode: 'relay', label: 'Acme via SoftdigitIMS', replyTo: 'shop@acme.test' },
  warnings: ['No email address is saved on the record. Type the address to send this to; it is used for this email only and is not saved.'],
};

/** The API as it answers for a customer with no email: one-click refused, the draft open for an address to be typed. */
function mockCustomerWithoutEmail(refused = refusal('EMAIL_RECIPIENT_MISSING', 'Customer email is missing for "Walk-in". You can also use "Edit and send" to type an address for this one email.')) {
  vi.mocked(api.post).mockImplementation(async (url: string) => {
    if (url.includes('draft=true')) return { data: { data: { sent: false, emailStatus: 'draft', draft: emptyDraft } } };
    throw refused;
  });
}

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('a one-click send to a customer with no email address', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens the composer from the list row, where an address can be typed, instead of only showing the refusal', async () => {
    mockCustomerWithoutEmail();
    renderWithProviders(<DocumentRowActions kind="invoice" id="inv-1" resend={false} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Send email' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByLabelText('To')).toHaveValue('');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('opens the composer from the document page too', async () => {
    mockCustomerWithoutEmail();
    renderWithProviders(<DocumentDetailActions kind="invoice" id="inv-1" resend={false} showHistory={false} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Send email' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByLabelText('To')).toHaveValue('');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('sends to the typed address from that composer', async () => {
    mockCustomerWithoutEmail();
    renderWithProviders(<DocumentRowActions kind="invoice" id="inv-1" resend={false} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Send email' }));
    await user.type(await screen.findByLabelText('To'), 'walk.in@shop.test');
    vi.mocked(api.post).mockResolvedValueOnce({ data: { data: { sent: true, to: 'walk.in@shop.test', sentVia: 'relay' } } });
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/invoices/inv-1/send', { to: 'walk.in@shop.test' }));
  });

  it('keeps showing any other refusal as an error and does not open the composer', async () => {
    mockCustomerWithoutEmail(refusal('BAD_REQUEST', 'Configure and verify a sender email.'));
    vi.mocked(api.post).mockRejectedValue(refusal('BAD_REQUEST', 'Configure and verify a sender email.'));
    renderWithProviders(<DocumentRowActions kind="invoice" id="inv-1" resend={false} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Send email' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Configure and verify a sender email.'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
