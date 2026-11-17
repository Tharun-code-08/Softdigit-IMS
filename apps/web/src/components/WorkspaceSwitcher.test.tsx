import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { switchWorkspace } from '@/lib/workspaces';
import { useAuthStore, type Workspace } from '@/store/authStore';

vi.mock('@/lib/workspaces', () => ({ switchWorkspace: vi.fn() }));
afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const asUser = (workspaces: Workspace[]) =>
  useAuthStore.setState({ user: { id: 'u', email: 'p@example.com', name: 'P', role: 'ADMIN', shopId: 's', permissions: [], workspaces } });
const show = () => render(<QueryClientProvider client={new QueryClient()}><WorkspaceSwitcher /></QueryClientProvider>);

describe('Workspace switcher', () => {
  it('is hidden for people in a single workspace', () => {
    asUser([{ companyId: 'A', companyName: 'Asha Traders', role: 'ADMIN', active: true }]);
    const { container } = show();
    expect(container).toBeEmptyDOMElement();
  });

  it('lists every workspace with the role held there, the active one ticked and not clickable', () => {
    asUser([
      { companyId: 'A', companyName: 'Asha Traders', role: 'ADMIN', active: true },
      { companyId: 'B', companyName: 'Ravi Stores', role: 'INVENTORY_MANAGER', active: false },
    ]);
    show();
    expect(screen.getByRole('group', { name: 'Switch workspace' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Asha Traders/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('button', { name: /Asha Traders/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Ravi Stores/ })).toHaveTextContent('inventory manager');
  });

  it('switches to the chosen workspace', async () => {
    asUser([
      { companyId: 'A', companyName: 'Asha Traders', role: 'ADMIN', active: true },
      { companyId: 'B', companyName: 'Ravi Stores', role: 'SALES', active: false },
    ]);
    vi.mocked(switchWorkspace).mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: /Ravi Stores/ }));
    expect(switchWorkspace).toHaveBeenCalledWith('B', expect.anything());
    expect(screen.getByText('Switching…')).toBeInTheDocument();
  });

  it('says so when the switch is refused (for example, removed meanwhile)', async () => {
    asUser([
      { companyId: 'A', companyName: 'Asha Traders', role: 'ADMIN', active: true },
      { companyId: 'B', companyName: 'Ravi Stores', role: 'SALES', active: false },
    ]);
    vi.mocked(switchWorkspace).mockRejectedValue({ response: { data: { error: { message: 'You are not a member of that workspace.' } } } });
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: /Ravi Stores/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not a member of that workspace');
  });
});
