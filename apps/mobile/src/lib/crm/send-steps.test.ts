import { beforeEach, describe, expect, it, vi } from 'vitest';

type Asked = { headers: Record<string, string> };
type Sent = { method: string; url: string; data: unknown; headers: Record<string, string> };
const mocks = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  get: vi.fn<(path: string, config: Asked) => Promise<{ status: number; data: unknown; headers: object }>>(),
  request: vi.fn<(sent: Sent) => Promise<{ data: unknown }>>(),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => mocks.stored.get(key) ?? null,
    setItem: async (key: string, value: string) => void mocks.stored.set(key, value),
    removeItem: async (key: string) => void mocks.stored.delete(key),
  },
}));
vi.mock('@/api/client', () => ({ api: { get: mocks.get, request: mocks.request } }));
vi.mock('@/lib/network', () => ({ isOnline: () => true }));
vi.mock('@/lib/save-key', () => ({ newSaveKey: () => 'key-of-the-form' }));

import { mobileConfigKey, type MobileConfig } from '@/hooks/use-mobile-config';
import { queryClient } from '@/lib/query-client';
import { forgetTaggedSettings } from '@/lib/settings-tag';
import type { ShopChoice } from '@/lib/working-shop';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { choiceOwner, useWorkingShopStore } from '@/store/workingShopStore';
import { crmSteps, stepsElsewhere, syncCrmSteps, takeStep } from './send-steps';
import { ownerOf, type Step } from './steps';

const shop = (id: string) => ({ id, shopNumber: id, shopName: id });
const user: AuthUser = { id: 'u1', email: null, name: 'Ravi', role: 'SALES', shopId: 'main', homeShopId: 'main', shops: [shop('main'), shop('town')], permissions: [], companyId: 'A' };
const town: ShopChoice = { shopId: 'town', across: false };
const settings = (usable: boolean): MobileConfig => ({ version: 1, modules: { crm: { usable, label: 'CRM', config: {} } } });
const waiting: Step = { id: 'k1', owner: ownerOf('u1', 'A'), companyId: 'A', kind: 'note', about: 'Meena', method: 'post', path: '/crm/leads/l1/notes', body: { note: 'Call again' }, savedAt: 1, state: 'pending' };
const note = { kind: 'note', about: 'Meena', method: 'post', path: '/crm/leads/l1/notes', body: { note: 'Call again' } } as const;
const noAnswer = Object.assign(new Error('Network Error'), { isAxiosError: true });
const choose = (choice: ShopChoice) => useWorkingShopStore.getState().set(choiceOwner(user), choice);

/** In which shops the server has the CRM on now. */
let isOnIn: (shop: string) => boolean;

beforeEach(() => {
  mocks.stored.clear();
  vi.clearAllMocks();
  queryClient.clear();
  forgetTaggedSettings();
  useWorkingShopStore.getState().clear();
  useAuthStore.getState().setSession('a', 'r', user);
  isOnIn = () => true;
  mocks.get.mockImplementation(async (_path, { headers }) => ({ status: 200, data: { data: settings(isOnIn(headers['X-Shop-Id'])) }, headers: {} }));
  mocks.request.mockImplementation(async () => ({ data: { data: { id: 'n1' } } }));
});

describe('what was done in the CRM without a signal', () => {
  it('waits while the CRM is switched off, also when the phone has not heard of that yet, and goes once it is on again', async () => {
    queryClient.setQueryData(mobileConfigKey(user, null), settings(true));
    isOnIn = () => false;
    await crmSteps.add(waiting);
    await syncCrmSteps();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(await crmSteps.list()).toEqual([waiting]);
    isOnIn = () => true;
    await syncCrmSteps();
    expect(mocks.request.mock.calls.map(([{ method, url, headers }]) => [method, url, headers['X-Idempotency-Key']])).toEqual([['post', '/crm/leads/l1/notes', 'k1']]);
    expect(await crmSteps.list()).toEqual([]);
  });

  it('goes by the settings of the shop that the person works in', async () => {
    isOnIn = (id) => id !== 'town';
    await crmSteps.add(waiting);
    choose(town);
    await syncCrmSteps();
    expect(mocks.request).not.toHaveBeenCalled();
    choose({ shopId: 'main', across: false });
    await syncCrmSteps();
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it('waits while nobody knows whether the CRM is on', async () => {
    mocks.get.mockRejectedValue(noAnswer);
    await crmSteps.add(waiting);
    await expect(syncCrmSteps()).rejects.toBe(noAnswer);
    // Nor does it go along with a step at its form, and neither of them counts as one that the server may have.
    expect(await takeStep(note)).toEqual({ sent: false });
    expect(mocks.request).not.toHaveBeenCalled();
    expect((await crmSteps.list()).map(({ id, state, unanswered }) => [id, state, unanswered])).toEqual([['k1', 'pending', undefined], ['key-of-the-form', 'pending', undefined]]);
  });

  it('asks the server for nothing while none of it waits', async () => {
    await crmSteps.add({ ...waiting, state: 'conflict' });
    await syncCrmSteps();
    expect([mocks.get.mock.calls.length, mocks.request.mock.calls.length]).toEqual([0, 0]);
  });

  it('is counted for the other companies too', async () => {
    await crmSteps.add(waiting);
    await crmSteps.add({ ...waiting, id: 'k2', owner: ownerOf('u1', 'B'), companyId: 'B' });
    await crmSteps.add({ ...waiting, id: 'k3', owner: ownerOf('u2', 'B'), companyId: 'B' });
    expect(await stepsElsewhere()).toBe(1);
  });
});

describe('a step at its form', () => {
  it('is done at once, under the settings that the app has read', async () => {
    queryClient.setQueryData(mobileConfigKey(user, null), settings(true));
    expect(await takeStep(note)).toEqual({ sent: true, answer: { id: 'n1' } });
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('is kept while the settings of this shop have the CRM off, and counts as one that never left', async () => {
    choose(town);
    queryClient.setQueryData(mobileConfigKey(user, town), settings(false));
    expect(await takeStep(note)).toEqual({ sent: false });
    expect(mocks.request).not.toHaveBeenCalled();
    const [kept] = await crmSteps.list();
    expect([kept.id, kept.state, kept.unanswered]).toEqual(['key-of-the-form', 'pending', undefined]);
  });

  it('takes none along that waited, when the CRM was switched off since the phone has read the settings', async () => {
    queryClient.setQueryData(mobileConfigKey(user, null), settings(true), { updatedAt: 1 });
    await crmSteps.add({ ...waiting, savedAt: 2 });
    isOnIn = () => false;
    expect(await takeStep(note)).toEqual({ sent: false });
    expect(mocks.request).not.toHaveBeenCalled();
    expect((await crmSteps.list()).map(({ id, state }) => [id, state])).toEqual([['k1', 'pending'], ['key-of-the-form', 'pending']]);
  });

  it('goes after the ones that waited, which ask for the settings once more', async () => {
    queryClient.setQueryData(mobileConfigKey(user, null), settings(true), { updatedAt: 1 });
    await crmSteps.add({ ...waiting, savedAt: 2 });
    await crmSteps.add({ ...waiting, id: 'k2', savedAt: 3 });
    expect(await takeStep(note)).toEqual({ sent: true, answer: { id: 'n1' } });
    expect(mocks.request.mock.calls.map(([{ headers }]) => headers['X-Idempotency-Key'])).toEqual(['k1', 'k2', 'key-of-the-form']);
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it('is kept when the settings do not come in the time that the step itself has', async () => {
    vi.useFakeTimers();
    mocks.get.mockReturnValue(new Promise(() => undefined));
    const ended = takeStep(note);
    await vi.advanceTimersByTimeAsync(16_000);
    vi.useRealTimers();
    expect(await ended).toEqual({ sent: false });
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('does not go by the settings that another shop has lent', async () => {
    choose(town);
    queryClient.setQueryData(mobileConfigKey(user, town), settings(true), { updatedAt: 0 });
    isOnIn = (id) => id !== 'town';
    expect(await takeStep(note)).toEqual({ sent: false });
    expect(mocks.request).not.toHaveBeenCalled();
  });
});

describe('as the app opens', () => {
  const soon = () => new Promise((resolve) => setTimeout(resolve, 5));
  const open = () => useAuthStore.getState().openSaved('a', 'r', user);

  it('nothing is sent before the server has said who the person is now', async () => {
    await crmSteps.add(waiting);
    open();
    const sync = syncCrmSteps();
    await soon();
    expect([mocks.get.mock.calls.length, mocks.request.mock.calls.length]).toEqual([0, 0]);
    useAuthStore.getState().setSession('a2', 'r2', user);
    await sync;
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another company is open by then', () => useAuthStore.getState().setSession('a2', 'r2', { ...user, companyId: 'B' })],
    ['the sign-in has ended', () => useAuthStore.getState().clear()],
  ])('it is kept as it is when %s', async (_what, happens) => {
    await crmSteps.add(waiting);
    open();
    const sync = syncCrmSteps();
    await soon();
    happens();
    await sync;
    expect(mocks.request).not.toHaveBeenCalled();
    expect(await crmSteps.list()).toEqual([waiting]);
  });
});
