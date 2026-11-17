import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { ComplianceHomePage, fixPath } from './ComplianceHomePage';

vi.mock('@/api/client', () => ({ api: { get: vi.fn() } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
afterEach(cleanup);

function show(data: unknown) {
  vi.mocked(api.get).mockImplementation(async (path: string) => ({ data: { data: path === '/compliance/tax-identity' ? data : { ewayBills: null, einvoices: null } } }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ComplianceHomePage /></MemoryRouter></QueryClientProvider>);
}

describe('Compliance home', () => {
  it('warns when e-way bills are on and the tax identity is incomplete, with a fix link', async () => {
    show({
      applies: true,
      ready: false,
      einvoicingAvailable: false,
      gstins: ['29ABCDE1234F1ZW'],
      items: [
        { key: 'gstin', ok: true, title: 'GSTIN', detail: '29ABCDE1234F1ZW' },
        { key: 'pan', ok: true, title: 'PAN', detail: 'ABCDE1234F' },
        { key: 'legal_name', ok: false, title: 'Legal name', detail: 'Add the legal name, as registered for GST.' },
        { key: 'address', ok: true, title: 'Address and state', detail: '12 MG Road (Karnataka)' },
      ],
    });
    expect(await screen.findByTestId('tax-identity-warning')).toHaveTextContent('legal name');
    const list = screen.getByRole('list', { name: 'Tax identity' });
    expect(within(list).getByRole('link', { name: 'Fix in Business profile' })).toHaveAttribute('href', '/onboarding');
  });

  it('shows no warning when nothing requires it or everything is set', async () => {
    show({ applies: false, ready: false, einvoicingAvailable: true, gstins: [], items: [{ key: 'gstin', ok: false, title: 'GSTIN', detail: 'Add the GSTIN' }] });
    await screen.findByText('Add the GSTIN');
    expect(screen.queryByTestId('tax-identity-warning')).toBeNull();
    expect(screen.getByRole('link', { name: 'Fix in GST setup' })).toHaveAttribute('href', '/accounting/gst');
  });

  it('sends fixes to GST setup with accounting, else to the shop and profile pages', () => {
    expect(fixPath('pan', true).to).toBe('/accounting/setup');
    expect(fixPath('gstin', false).to).toBe('/plants');
    expect(fixPath('address', false).to).toBe('/onboarding');
  });
});
