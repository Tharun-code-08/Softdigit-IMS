import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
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
    expect(screen.getByRole('link', { name: 'Fix in GST setup' })).toHaveAttribute('href', '/compliance/gst');
  });

  it('sends fixes to GST setup with GST & TDS on, else to the shop and profile pages', () => {
    expect(fixPath('gstin', true).to).toBe('/compliance/gst');
    expect(fixPath('address', true, false).to).toBe('/compliance/gst');
    expect(fixPath('gstin', false).to).toBe('/plants');
    expect(fixPath('address', false).to).toBe('/onboarding');
  });

  it('fixes the PAN in the books when Accounting is on, else in the business profile', () => {
    expect(fixPath('pan', true, true).to).toBe('/accounting/setup');
    // GST & TDS without the books: the books' set-up page would not open.
    expect(fixPath('pan', true, false)).toEqual({ to: '/onboarding', label: 'Business profile' });
    expect(fixPath('pan', false, true).to).toBe('/accounting/setup');
    // An older API reports one flag: the two went together then.
    expect(fixPath('pan', true).to).toBe('/accounting/setup');
    expect(fixPath('pan', false).to).toBe('/onboarding');
  });

  it('uses what the API says about the books for the PAN fix', async () => {
    show({ applies: true, ready: false, einvoicingAvailable: true, booksAvailable: false, gstins: [], items: [{ key: 'pan', ok: false, title: 'PAN', detail: 'Add the PAN' }] });
    await screen.findByText('Add the PAN');
    expect(screen.getByRole('link', { name: 'Fix in Business profile' })).toHaveAttribute('href', '/onboarding');
  });

  it('links the audit log for people who may read it', async () => {
    const identity = { applies: false, ready: true, einvoicingAvailable: true, gstins: [], items: [] };
    show(identity);
    await screen.findByRole('heading', { name: 'Compliance' });
    expect(screen.queryByRole('link', { name: 'Audit log' })).toBeNull();
    cleanup();
    useAuthStore.getState().setSession('tok', { id: 'u1', email: 'a@example.com', name: 'A', role: 'ACCOUNTANT', shopId: null, companyId: 'c1', permissions: ['audit_log:read'] });
    show(identity);
    expect(await screen.findByRole('link', { name: 'Audit log' })).toHaveAttribute('href', '/settings/audit');
    useAuthStore.getState().clear();
  });
});
