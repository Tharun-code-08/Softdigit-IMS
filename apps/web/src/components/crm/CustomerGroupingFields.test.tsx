import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CustomerGroupingFields } from './CustomerGroupingFields';

const state = { usable: true };
const trees: Record<string, unknown[]> = {
  'customer-groups': [
    { id: 'all', name: 'All customers', parentId: null, isGroup: true, isActive: true },
    { id: 'chains', name: 'Retail chains', parentId: 'all', isGroup: false, isActive: true },
    { id: 'walk-in', name: 'Walk-in', parentId: 'all', isGroup: false, isDefault: true, isActive: true },
  ],
  territories: [{ id: 'delhi', name: 'Delhi', parentId: null, isGroup: false, isActive: true }],
  'sales-persons': [{ id: 'asha', name: 'Asha', parentId: null, isGroup: false, isActive: true }],
};
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => () => state.usable }));
vi.mock('@/hooks/use-crm', () => ({ useCrmNodes: (kind: string) => ({ data: trees[kind] }) }));

const value = { customerGroupId: '', territoryId: '', salesPersonId: '' };

describe('CustomerGroupingFields', () => {
  it('offers groups that take customers, by their place in the tree, and names the default on a new customer', () => {
    state.usable = true;
    const onChange = vi.fn();
    render(<CustomerGroupingFields value={value} onChange={onChange} creating />);
    const groups = screen.getByLabelText('Customer group');
    expect(within(groups).getAllByRole('option').map((o) => o.textContent)).toEqual(['Company default (Walk-in)', 'All customers › Retail chains', 'All customers › Walk-in']);
    // No default territory: blank is none.
    expect(within(screen.getByLabelText('Territory')).getAllByRole('option')[0]).toHaveTextContent('None');
    fireEvent.change(screen.getByLabelText('Sales person'), { target: { value: 'asha' } });
    expect(onChange).toHaveBeenCalledWith({ salesPersonId: 'asha' });
  });

  it('says None (it clears) when editing, and shows nothing while customer groups are off', () => {
    state.usable = true;
    const { unmount } = render(<CustomerGroupingFields value={value} onChange={vi.fn()} creating={false} />);
    expect(within(screen.getByLabelText('Customer group')).getAllByRole('option')[0]).toHaveTextContent('None');
    unmount();
    state.usable = false;
    render(<CustomerGroupingFields value={value} onChange={vi.fn()} creating />);
    expect(screen.queryByTestId('customer-grouping')).toBeNull();
  });
});
