import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { OTHER_SHOP, SHOP, answerGet, ok, refusal, setup, show, signIn } from '@/features/crm/test-kit';
import type { MarketplaceConnection, Marketplaces } from '@/features/crm/types';
import { FormsPage } from './FormsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { baseURL: '/api/v1' } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const connection = (more: Partial<MarketplaceConnection> = {}): MarketplaceConnection => ({
  id: 'm1', marketplace: 'indiamart', shopId: SHOP.id, active: true, addressSet: true, keysSet: false, stopped: false, problem: null, lastLead: null, answeredAt: null, received: 0, waiting: 0, failed: 0, ...more,
});
const answer = (...connections: MarketplaceConnection[]): Marketplaces => ({
  base: 'https://api.shop.test',
  marketplaces: [
    { key: 'indiamart', name: 'IndiaMART', sends: true, keys: [{ name: 'key', label: 'CRM key (Pull API)' }] },
    { key: 'tradeindia', name: 'TradeIndia', sends: false, keys: [{ name: 'userId', label: 'User ID' }, { name: 'profileId', label: 'Profile ID' }, { name: 'key', label: 'Key' }] },
    { key: 'justdial', name: 'JustDial', sends: true, keys: [] },
  ],
  connections,
});

let now: Marketplaces;
const features = (more: object) => ({ '/crm/setup': setup({ features: { ...setup().document.features, ...more } }), '/crm/marketplaces': () => now });
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.clearAllMocks();
  now = answer();
  signIn({ role: 'OWNER', permissions: ['crm_lead:read', 'crm_lead:company', 'crm_config:write'], shops: [SHOP, OTHER_SHOP] });
  // Only marketplaces are on: the forms, which would be refused, are not asked for.
  answerGet(api.get, features({ marketplaces: true }));
  for (const write of [api.put, api.delete]) write.mockResolvedValue(ok({ id: 'm1' }));
});
const open = () => show('/crm/forms', { '/crm/forms': <FormsPage /> });
const card = async () => within(await screen.findByRole('region', { name: 'Leads from marketplaces' }));
const pick = async (list: string, choice: string) => {
  fireEvent.click(screen.getByRole('combobox', { name: list }));
  fireEvent.click(await screen.findByRole('option', { name: choice }));
};

describe('leads from marketplaces', () => {
  it('connects IndiaMART without a key and shows the address once, with what to do', async () => {
    api.post.mockImplementation(async () => { now = answer(connection()); return ok({ id: 'm1', path: '/api/v1/public/crm/marketplaces/abc/s3cret' }); });
    open();
    fireEvent.click(await (await card()).findByRole('button', { name: 'Connect a marketplace' }));
    await pick('Marketplace', 'IndiaMART');
    await pick('Shop that gets the leads', OTHER_SHOP.name);
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/marketplaces', { marketplace: 'indiamart', shopId: OTHER_SHOP.id }));
    expect(await screen.findByLabelText(/^Address for IndiaMART/)).toHaveValue('https://api.shop.test/api/v1/public/crm/marketplaces/abc/s3cret');
    expect(screen.getByText(/Push API/)).toBeInTheDocument();
  });

  it('asks for the keys of TradeIndia before it connects', async () => {
    api.post.mockResolvedValue(ok({ id: 'm2', path: null }));
    open();
    fireEvent.click(await (await card()).findByRole('button', { name: 'Connect a marketplace' }));
    await pick('Marketplace', 'TradeIndia');
    expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled();
    for (const [label, value] of [['User ID', '11'], ['Profile ID', '22'], ['Key', 'made-up-key']]) fireEvent.change(screen.getByLabelText(label!), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/marketplaces', { marketplace: 'tradeindia', shopId: SHOP.id, keys: { userId: '11', profileId: '22', key: 'made-up-key' } }));
  });

  it('shows the last enquiry and a refused key, and takes a new one without showing it', async () => {
    now = answer(connection({ keysSet: true, stopped: true, received: 4, failed: 1, problem: 'IndiaMART did not accept your key.', lastLead: { at: '2026-12-29T04:00:00.000Z', product: 'Steel rack' } }));
    open();
    const part = await card();
    expect(await part.findByText('Needs a new key')).toBeInTheDocument();
    expect(part.getByText('IndiaMART did not accept your key.')).toBeInTheDocument();
    expect(part.getByText(/^Last enquiry: .*Steel rack$/)).toBeInTheDocument();
    expect(part.getByText(/4 received, 1 could not be made into a lead/)).toBeInTheDocument();
    fireEvent.click(part.getByRole('button', { name: /^Enter a new key for IndiaMART/ }));
    fireEvent.change(part.getByLabelText('CRM key (Pull API)'), { target: { value: 'another-key' } });
    fireEvent.click(part.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/crm/marketplaces/m1/keys', { keys: { key: 'another-key' } }));
    await waitFor(() => expect(part.queryByLabelText('CRM key (Pull API)')).toBeNull());
  });

  it('pauses at once, and disconnects only after asking', async () => {
    now = answer(connection());
    open();
    const part = await card();
    fireEvent.click(await part.findByRole('button', { name: /^Pause IndiaMART/ }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/crm/marketplaces/m1', { active: false }));
    fireEvent.click(part.getByRole('button', { name: /^Disconnect IndiaMART/ }));
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/crm/marketplaces/m1'));
  });

  it('says why when the server refuses', async () => {
    api.post.mockRejectedValue(refusal(409, 'CONFLICT', 'This shop is connected to JustDial already'));
    open();
    fireEvent.click(await (await card()).findByRole('button', { name: 'Connect a marketplace' }));
    await pick('Marketplace', 'JustDial');
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This shop is connected to JustDial already'));
  });

  it('is not there while it is switched off', async () => {
    answerGet(api.get, features({}));
    open();
    expect(await screen.findByText('Lead forms is switched off')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Leads from marketplaces' })).toBeNull();
  });
});
