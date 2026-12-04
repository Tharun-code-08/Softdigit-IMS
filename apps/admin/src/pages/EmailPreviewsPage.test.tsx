import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { EmailPreviewsPage } from './EmailPreviewsPage';

const wrap = (body: unknown) => ({ data: { success: true, data: body } });

describe('email designs page', () => {
  it('lists the emails, shows one in a sandboxed frame, and sends them all to the admin', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) =>
      url === '/platform/email-previews'
        ? wrap([{ id: 'security-signup-code', label: 'Sign-up code', kind: 'security', subject: 'Your code' }])
        : wrap({ id: 'security-signup-code', label: 'Sign-up code', kind: 'security', subject: 'Your code – SoftdigitIMS', text: 'Your code: 123456', html: '<p>123456</p>' }),
    );
    const post = vi.spyOn(api, 'post').mockResolvedValue(wrap({ to: 'admin@example.com', sent: 34, failed: [] }));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><EmailPreviewsPage /></QueryClientProvider>);

    await userEvent.click(await screen.findByRole('button', { name: /Sign-up code/ }));
    const frame = await screen.findByTitle('Preview: Sign-up code');
    expect(frame).toHaveAttribute('sandbox', '');
    expect(screen.getByText('Your code – SoftdigitIMS')).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText('Show the plain-text part'));
    expect(screen.getByText('Your code: 123456')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Send all to me' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Sent 34 emails to admin@example.com.');
    expect(post).toHaveBeenCalledWith('/platform/email-previews/send', {});
  });
});
