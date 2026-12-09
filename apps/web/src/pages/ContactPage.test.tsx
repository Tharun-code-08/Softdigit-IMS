import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ContactPage } from './ContactPage';
import { api } from '@/api/client';
import { sendTalkToUsForm } from '@/test/talk-to-us';

vi.mock('@/api/client', () => ({ api: { post: vi.fn() } }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.post).mockResolvedValue({ data: { data: { ok: true } } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const renderPage = () => render(<MemoryRouter><ContactPage /></MemoryRouter>);

describe('Contact page', () => {
  it('has the form inline, what happens next and the support hours', () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Talk to us' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'What happens next' })).toBeInTheDocument();
    expect(screen.getByText(/Monday to Saturday, 10 am to 7 pm India time/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Your name/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Request a call' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('sends the request as contact_page', async () => {
    const user = userEvent.setup();
    renderPage();
    await sendTalkToUsForm(user);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/public/leads', expect.objectContaining({ source: 'contact_page', website: '' })));
    expect(await screen.findByText(/Our team will call you within one working day/)).toBeInTheDocument();
  });

  it('shows the WhatsApp button only when the sales number is set', () => {
    vi.stubEnv('VITE_SALES_WHATSAPP', '919876543210');
    renderPage();
    expect(screen.getByRole('link', { name: 'Chat on WhatsApp' })).toHaveAttribute('href', expect.stringContaining('https://wa.me/919876543210'));
    cleanup();
    vi.stubEnv('VITE_SALES_WHATSAPP', '');
    renderPage();
    expect(screen.queryByRole('link', { name: 'Chat on WhatsApp' })).not.toBeInTheDocument();
  });
});
