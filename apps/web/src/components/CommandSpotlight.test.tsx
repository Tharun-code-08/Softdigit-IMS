import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CommandSpotlight } from './CommandSpotlight';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
vi.mock('@/api/client', () => ({ api:{ get:vi.fn() } }));
afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); useAuthStore.setState({ meConfig:null, user:{ id:'employee', companyId:'company-1', email:'employee@example.test', name:'Employee', role:'EMPLOYEE', shopId:'s1', permissions:['product:read'] } }); });
function Destination() { const location = useLocation(); return <p>{location.pathname + location.search}</p>; }
function setup() {
  const client = new QueryClient({ defaultOptions:{ queries:{ retry:false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><Routes><Route path="/" element={<CommandSpotlight open onOpenChange={vi.fn()} />} /><Route path="/products" element={<Destination />} /><Route path="/invoices" element={<Destination />} /><Route path="/invoices/new" element={<Destination />} /><Route path="/invoices/:id" element={<Destination />} /></Routes></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}
describe('workspace record search', () => {
  it('searches the permitted API and opens the matching record', async () => {
    vi.mocked(api.get).mockResolvedValue({ data:{ data:[{ id:'p1', productCode:'SKU-1', description:'Alpha item' }] } });
    const user = setup(); await user.type(screen.getByRole('textbox', { name:'Search records and pages' }), 'Alpha');
    const result = await screen.findByRole('button', { name:/Alpha item/ });
    expect(api.get).toHaveBeenCalledWith('/products', expect.objectContaining({ params:expect.objectContaining({ search:'Alpha', limit:6 }) }));
    expect(api.get).not.toHaveBeenCalledWith('/customers', expect.anything());
    expect(api.get).not.toHaveBeenCalledWith('/suppliers', expect.anything());
    await user.click(result);
    expect(await screen.findByText('/products?search=SKU-1&record=p1')).toBeInTheDocument();
  });
  it('keeps available records when another permitted module fails', async () => {
    useAuthStore.setState({ user:{ ...useAuthStore.getState().user!, role:'OWNER' } });
    vi.mocked(api.get).mockImplementation(async path => {
      if (path === '/customers') throw new Error('Unavailable');
      return { data:{ data:path === '/products' ? [{ id:'p1', productCode:'SKU-1', description:'Alpha item' }] : [] } };
    });
    const user = setup(); await user.type(screen.getByRole('textbox', { name:'Search records and pages' }), 'Alpha');
    await screen.findByRole('button', { name:/Alpha item/ });
    await waitFor(() => expect(screen.getByText(/Some records could not be searched/)).toBeInTheDocument());
  });
  it('finds leads, deals, people and companies of the CRM, and is quiet where deals are switched off', async () => {
    const sales = { ...useAuthStore.getState().user!, role:'SALES' as const, permissions:['crm_lead:read'] };
    const usable = (on: boolean) => ({ usable:on, label:'x', config:{ mandatoryFields:[], hiddenFields:[] } });
    useAuthStore.setState({ user:sales, meConfig:{ userId:sales.id, data:{ version:2, modules:{ crm:usable(true) }, sidebar:[], preferences:{} } as never } as never });
    vi.mocked(api.get).mockImplementation(async path => {
      if (path === '/crm/deals') throw Object.assign(new Error('off'), { response:{ status:403 } });
      return { data:{ data:{ items: path === '/crm/leads' ? [{ id:'l1', name:'Ravi Kumar', need:'Chairs' }] : path === '/crm/people' ? [{ id:'c1', name:'Ravi K', phone:'90000' }] : [] } } };
    });
    const user = setup(); await user.type(screen.getByRole('textbox', { name:'Search records and pages' }), 'Ravi');
    expect(await screen.findByRole('button', { name:/Ravi Kumar/ })).toHaveTextContent('Lead · Chairs');
    expect(screen.getByRole('button', { name:/Ravi K\b.*Person/ })).toBeInTheDocument();
    expect(screen.queryByText(/Some records could not be searched/)).toBeNull();
    expect(api.get).toHaveBeenCalledWith('/crm/leads', expect.objectContaining({ params:{ q:'Ravi', limit:6, closed:'true' } }));
    expect(api.get).toHaveBeenCalledWith('/crm/people', expect.objectContaining({ params:{ q:'Ravi', limit:6 } }));
  });
  it('searches invoices only when the invoices module is usable, and opens the invoice page', async () => {
    const owner = { ...useAuthStore.getState().user!, role:'OWNER' as const };
    const usable = (on: boolean) => ({ usable:on, label:'x', config:{ mandatoryFields:[], hiddenFields:[] } });
    useAuthStore.setState({ user:owner, meConfig:{ userId:owner.id, data:{ version:2, modules:{ products:usable(false), customers:usable(false), suppliers:usable(false), 'purchase-orders':usable(false), 'supplier-bills':usable(false), invoices:usable(true) }, sidebar:[], preferences:{} } as never } as never });
    vi.mocked(api.get).mockResolvedValue({ data:{ data:[{ id:'i1', invoiceNumber:'INV-1' }] } });
    const user = setup(); await user.type(screen.getByRole('textbox', { name:'Search records and pages' }), 'INV');
    const result = await screen.findByRole('button', { name:/INV-1/ });
    expect(api.get).toHaveBeenCalledWith('/invoices', expect.objectContaining({ params:expect.objectContaining({ search:'INV', take:6 }) }));
    expect(api.get).not.toHaveBeenCalledWith('/products', expect.anything());
    expect(api.get).not.toHaveBeenCalledWith('/supplier-bills', expect.anything());
    await user.click(result);
    expect(await screen.findByText('/invoices/i1')).toBeInTheDocument();
  });
});
