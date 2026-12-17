import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { WorkspaceSender } from '@/lib/whatsapp-sender-api';
import { WhatsAppSenderPanel } from './WhatsAppSenderPanel';

const CO = '5d1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';
const templates = (status: string) => [{ kind: 'invoice', label: 'Sales invoices', status, rejectedReason: null }];
const data: WorkspaceSender = {
  choice: null,
  current: '7000007',
  platformMissing: false,
  options: [
    { phoneNumberId: '9000009', source: 'PLATFORM', verifiedName: 'SoftDigit', displayPhone: '+91 90255 60686', templates: templates('NOT_SUBMITTED'), ready: false },
    { phoneNumberId: '7000007', source: 'OWN', verifiedName: 'Welsolved', displayPhone: '+1 555 873 3190', templates: templates('APPROVED'), ready: true },
  ],
};

function show() {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data } });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <WhatsAppSenderPanel companyId={CO} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('WhatsApp sender panel', () => {
  it('will not switch to an account with templates still to approve, and can send them to Meta', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data } });
    const user = show();
    await user.click(await screen.findByRole('radio', { name: /SoftDigit/ }));
    await user.type(screen.getByLabelText('Reason'), 'Move to Softdigit');
    expect(screen.getByRole('button', { name: 'Change sender' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Send templates to Meta and check approval' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/platform/tenants/${CO}/whatsapp-sender/templates`, { phoneNumberId: '9000009' }));
  });

  it('switches to an approved account with a reason', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true, data: { ...data, choice: '7000007' } } });
    const user = show();
    await user.click(await screen.findByRole('radio', { name: /Welsolved/ }));
    await user.type(screen.getByLabelText('Reason'), 'Keep on Welsolved');
    await user.click(screen.getByRole('button', { name: 'Change sender' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith(`/platform/tenants/${CO}/whatsapp-sender`, { phoneNumberId: '7000007', reason: 'Keep on Welsolved' }));
  });
});
