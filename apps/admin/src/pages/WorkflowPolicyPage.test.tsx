import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { policyAdminApi } from '@/lib/workflow-admin-api';
import { orderedPolicies, PolicyRulesPage } from './WorkflowPolicyPage';

const rule = (id: string, priority: number) => ({ id, name: `Rule ${id}`, scope: 'purchase_order', priority, enabled: true });

describe('orderedPolicies', () => {
  it('follows the edited order and keeps rules it does not name at the end', () => {
    const list = [rule('a', 1), rule('b', 2), rule('c', 3)];
    expect(orderedPolicies(list, ['c', 'a', 'b']).map((p) => p.id)).toEqual(['c', 'a', 'b']);
    expect(orderedPolicies(list, ['b']).map((p) => p.id)).toEqual(['b', 'a', 'c']);
    expect(orderedPolicies(list, ['gone', 'a']).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(orderedPolicies(list, []).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('Policy rules order', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows a dragged rule in its new place and saves that order', async () => {
    vi.spyOn(policyAdminApi, 'vocabulary').mockResolvedValue({ scopes: [], comparators: [], actions: [] } as never);
    vi.spyOn(policyAdminApi, 'list').mockResolvedValue([rule('a', 1), rule('b', 2), rule('c', 3)] as never);
    const reorder = vi.spyOn(policyAdminApi, 'reorder').mockResolvedValue([] as never);

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/tenants/co-1/policies']}>
          <Routes><Route path="/tenants/:companyId/policies" element={<PolicyRulesPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText('Rule c');
    const names = () => screen.getAllByText(/^Rule [abc]$/).map((el) => el.textContent);
    expect(names()).toEqual(['Rule a', 'Rule b', 'Rule c']);

    // Drag "Rule c" onto "Rule a".
    const card = (id: string) => screen.getByText(`Rule ${id}`).closest('div') as HTMLElement;
    const data = new Map<string, string>();
    const dataTransfer = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '' };
    fireEvent.dragStart(card('c'), { dataTransfer });
    fireEvent.drop(card('a'), { dataTransfer });

    expect(names()).toEqual(['Rule c', 'Rule a', 'Rule b']);
    expect(within(card('c')).getByText(/priority 3/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Save order' }));
    expect(reorder).toHaveBeenCalledWith('co-1', ['c', 'a', 'b']);
  });
});
