import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { WorkspaceBusinessTemplate } from '@/lib/business-template-api';
import { BusinessTemplatePanel } from './BusinessTemplatePanel';
import { choose } from '@/test/choose';

const CO = '5d1f6c2a-3b4e-4f5a-8b6c-7d8e9f0a1b2c';
const data: WorkspaceBusinessTemplate = {
  template: null,
  options: [
    { key: 'retail', label: 'Retail', industry: 'Retail' },
    { key: 'guest-house', label: 'Guest house', industry: 'Guest house' },
  ],
  behaviour: { 'guest-house': 'Canteen menu at the till, and kg/g converting by themselves.' },
};

function show(current: WorkspaceBusinessTemplate = data) {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: current } });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BusinessTemplatePanel companyId={CO} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

describe('Business template panel', () => {
  it('says the workspace cannot change it, and what a behaviour-changing template switches on', async () => {
    show();
    expect(await screen.findByText(/cannot change this itself/)).toBeInTheDocument();
    await choose(screen.getByLabelText('Template'), 'guest-house');
    expect(screen.getByText(/kg\/g converting by themselves/)).toBeInTheDocument();
  });

  it('needs a reason, then sets the template for this workspace', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true, data: { ...data, template: 'guest-house' } } });
    const user = show();
    await choose(await screen.findByLabelText('Template'), 'guest-house');
    expect(screen.getByRole('button', { name: 'Change business template' })).toBeDisabled();
    await user.type(screen.getByLabelText('Reason'), 'Guest house client');
    await user.click(screen.getByRole('button', { name: 'Change business template' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith(`/platform/tenants/${CO}/business-template`, { template: 'guest-house', reason: 'Guest house client' }));
  });

  it('can take a workspace back to none', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true, data } });
    const user = show({ ...data, template: 'guest-house' });
    expect(await screen.findByText('Guest house', { selector: 'span', ignore: '[role="combobox"] *' })).toBeInTheDocument();
    await choose(screen.getByLabelText('Template'), 'none');
    await user.type(screen.getByLabelText('Reason'), 'Moved out of guest house');
    await user.click(screen.getByRole('button', { name: 'Change business template' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith(`/platform/tenants/${CO}/business-template`, { template: null, reason: 'Moved out of guest house' }));
  });
});
