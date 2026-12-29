import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ExtensionScreenPage } from './ExtensionScreenPage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { success: true, data: [] } })), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-extensions', async (original) => ({
  ...(await original<typeof import('@/hooks/use-extensions')>()),
  useExtensionScreen: () => ({
    isLoading: false,
    isError: false,
    data: {
      extension: { id: 'clinic', name: 'Clinic', version: '1.0.0' },
      screen: { key: 'patients', type: 'list', title: 'Patients', entity: 'patient', columns: ['name'], actions: [{ key: 'open', label: 'Open', action: 'screen.open', target: 'patient' }] },
      entity: { key: 'patient', label: 'Patient', pluralLabel: 'Patients', titleField: 'name', description: null },
      fields: [{ fieldKey: 'name', label: 'Name', type: 'TEXT', helpText: null }],
      workflow: null,
      screens: [{ key: 'patients', type: 'list', title: 'Patients' }, { key: 'patient', type: 'detail', title: 'Patient' }],
      canWrite: true,
    },
  }),
  useExtensionRecords: () => ({ isLoading: false, isError: false, data: LIST }),
}));

// One object for every render: the page copies the cursor out of it in an effect.
const LIST = vi.hoisted(() => ({ items: [{ id: 'rec-1', entity: 'patient', title: 'Asha', data: { name: 'Asha' } }], nextCursor: null }));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

describe('ExtensionScreenPage rows', () => {
  it('opens a record from anywhere on the row', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/extensions/clinic/patients']}>
          <Routes>
            <Route path="/extensions/:extensionId/:screenKey" element={<ExtensionScreenPage />} />
          </Routes>
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('cell', { name: 'Asha' }));
    expect(screen.getByTestId('where').textContent).toBe('/extensions/clinic/patient?record=rec-1');
  });
});
