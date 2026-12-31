import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { answerGet, ok, setup, show, signIn } from '@/features/crm/test-kit';
import type { LeadForms, MetaPages } from '@/features/crm/types';
import { FormsPage } from './FormsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { baseURL: '/api/v1' } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const signInWithFacebook = vi.hoisted(() => vi.fn());
vi.mock('@/lib/facebook-sdk', () => ({ signInWithFacebook, FacebookSignInCancelled: class extends Error {} }));

const forms: LeadForms = { base: null, protection: true, files: false, doors: { forms: true, hooks: false, googleLeads: false }, sources: [], forms: [] };
const pages = (more: Partial<MetaPages> = {}): MetaPages => ({
  login: { appId: '111', configId: '222' },
  forms: [{ id: 'f1', name: 'Website enquiry' }],
  pages: [{ id: 'p1', pageId: '999', name: 'My shop page', formId: null, lastError: 'Error validating access token', received: 2, waiting: 1, failed: 0, tests: 1 }],
  ...more,
});

let now: MetaPages;
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.clearAllMocks();
  now = pages();
  signIn({ role: 'OWNER', permissions: ['crm_lead:read', 'crm_lead:company', 'crm_config:write'] });
  answerGet(api.get, { '/crm/setup': setup({ features: { ...setup().document.features, forms: true, metaLeads: true } }), '/crm/forms': forms, '/crm/meta-pages': () => now });
  api.post.mockResolvedValue(ok({ added: 1, taken: ['Another shop'] }));
  api.put.mockResolvedValue(ok({ id: 'p1' }));
  api.delete.mockResolvedValue(ok({ id: 'p1' }));
});
const open = () => show('/crm/forms', { '/crm/forms': <FormsPage /> });
const card = async () => within(await screen.findByRole('region', { name: 'Facebook and Instagram forms' }));

describe('Facebook and Instagram forms', () => {
  it('connects with the code of the sign-in, and says which Page is taken', async () => {
    signInWithFacebook.mockResolvedValue('one-time');
    open();
    fireEvent.click(await (await card()).findByRole('button', { name: 'Connect a Facebook Page' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/meta-pages/connect', { code: 'one-time' }));
    expect(signInWithFacebook).toHaveBeenCalledWith('111', '222');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Another shop')));
  });

  it('shows what each Page brought and what Meta refused, and feeds it into a lead form', async () => {
    open();
    const part = await card();
    expect(await part.findByText('My shop page')).toBeInTheDocument();
    expect(part.getByText('2 received, 1 waiting, 1 test')).toBeInTheDocument();
    expect(part.getByText(/Error validating access token/)).toBeInTheDocument();
    fireEvent.click(part.getByRole('combobox', { name: 'Lead form for My shop page' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Website enquiry' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/crm/meta-pages/p1', { formId: 'f1' }));
  });

  it('disconnects only after asking', async () => {
    open();
    fireEvent.click(await (await card()).findByRole('button', { name: 'Disconnect My shop page' }));
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/crm/meta-pages/p1'));
  });

  it('says so when the server is not set up for it', async () => {
    now = pages({ login: null, pages: [] });
    open();
    expect(await (await card()).findByText(/not set up on this server/)).toBeInTheDocument();
    expect((await card()).queryByRole('button', { name: 'Connect a Facebook Page' })).toBeNull();
  });

  it('is not there when it is switched off, or for somebody of one shop', async () => {
    signIn({ role: 'MANAGER', permissions: ['crm_lead:read', 'crm_config:write'] });
    open();
    expect(await screen.findByText('No forms yet')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Facebook and Instagram forms' })).toBeNull();
    expect(api.get).not.toHaveBeenCalledWith('/crm/meta-pages', expect.anything());
    expect(api.get).not.toHaveBeenCalledWith('/crm/meta-pages');
  });
});
