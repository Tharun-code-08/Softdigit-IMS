import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PickListPage } from './PickListPage';

const seen: string[][] = [];
vi.mock('@/hooks/use-delivery-notes', () => ({
  usePickList: (ids: string[]) => {
    seen.push(ids);
    return {
      data: ids.length
        ? {
            shop: { id: 's1', shopName: 'Main street' },
            notes: [
              { id: 'dn-1', dnNumber: 'DLV00001', status: 'DRAFT', customerName: 'Asha' },
              { id: 'dn-2', dnNumber: 'DLV00002', status: 'POSTED', customerName: 'Ravi' },
            ],
            locations: [
              { location: { id: 'l1', code: 'A1', name: 'Aisle 1' }, lines: [{ productId: 'p1', productCode: 'TEE-S', description: 'Tee', uom: 'PCS', quantity: '9', notes: ['DLV00001', 'DLV00002'] }] },
              { location: null, lines: [{ productId: 'p2', productCode: 'CAP', description: 'Cap', uom: 'PCS', quantity: '2', notes: ['DLV00002'] }] },
            ],
          }
        : undefined,
      isError: false,
    };
  },
}));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));

describe('PickListPage (B3.5d)', () => {
  it('shows each storage location with what to take, and for which notes', () => {
    render(
      <MemoryRouter initialEntries={['/delivery-notes/pick-list?ids=dn-1,dn-2']}>
        <PickListPage />
      </MemoryRouter>,
    );
    expect(seen.at(-1)).toEqual(['dn-1', 'dn-2']);
    expect(screen.getByTestId('pick-list')).toHaveTextContent('Main street · DLV00001 (Asha), DLV00002 (Ravi)');
    const [aisle, none] = screen.getAllByTestId('pick-location');
    expect(within(aisle).getByRole('heading')).toHaveTextContent('A1 · Aisle 1');
    expect(aisle).toHaveTextContent('TEE-S Tee9 PCSDLV00001, DLV00002');
    expect(within(none).getByRole('heading')).toHaveTextContent('No storage location');
    expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled();
  });

  it('asks for notes when none are given', () => {
    render(
      <MemoryRouter initialEntries={['/delivery-notes/pick-list']}>
        <PickListPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Choose delivery notes to pick.')).toBeInTheDocument();
    expect(screen.queryByTestId('pick-list')).toBeNull();
  });
});
