import { beforeEach, describe, expect, it, vi } from 'vitest';

type Asked = { headers: Record<string, string>; validateStatus: (code: number) => boolean };
const mocks = vi.hoisted(() => ({ get: vi.fn<(path: string, config: Asked) => Promise<{ status: number; data: unknown; headers: Record<string, string> }>>() }));
vi.mock('@/api/client', () => ({ api: { get: mocks.get } }));

import { forgetTaggedSettings } from '@/lib/settings-tag';
import type { AuthUser } from '@/store/authStore';
import { fetchMobileConfig, mobileConfigKey } from './use-mobile-config';

const shop = (id: string) => ({ id, shopNumber: id, shopName: id });
const ravi: AuthUser = { id: 'u1', email: null, name: 'Ravi', role: 'OWNER', shopId: 'main', homeShopId: 'main', shops: [shop('main'), shop('town')], permissions: [], companyId: 'A' };
const town = { shopId: 'town', across: false };
const settings = (version: number) => ({ version, modules: {} });
const whole = (version: number) => ({ status: 200, data: { success: true, data: settings(version) }, headers: { etag: `"${version}"` } });
const NOT_CHANGED = { status: 304, data: '', headers: {} };
const sent = () => mocks.get.mock.calls.map(([, { headers }]) => [headers['X-Shop-Id'], headers['If-None-Match']]);

beforeEach(() => {
  vi.clearAllMocks();
  forgetTaggedSettings();
});

describe('the settings', () => {
  it('are asked for with their tag, and are the same object when they have not changed', async () => {
    mocks.get.mockResolvedValueOnce(whole(1)).mockResolvedValueOnce(NOT_CHANGED).mockResolvedValueOnce(whole(2));
    const first = await fetchMobileConfig(ravi, null);
    expect(first).toEqual(settings(1));
    expect(await fetchMobileConfig(ravi, null)).toBe(first);
    expect(await fetchMobileConfig(ravi, null)).toEqual(settings(2));
    expect(sent()).toEqual([['none', undefined], ['none', '"1"'], ['none', '"1"']]);
  });

  it('take "not changed" for an answer, and a refusal for none', async () => {
    mocks.get.mockResolvedValueOnce(whole(1));
    await fetchMobileConfig(ravi, null);
    const { validateStatus } = mocks.get.mock.calls[0][1];
    expect([200, 304, 401, 403, 500].map(validateStatus)).toEqual([true, true, false, false, false]);
  });

  it('name the shop that they are for, and have a tag for each shop, person and company', async () => {
    mocks.get.mockImplementation(async () => whole(mocks.get.mock.calls.length));
    await fetchMobileConfig(ravi, null);
    await fetchMobileConfig(ravi, town);
    await fetchMobileConfig({ ...ravi, companyId: 'B' }, null);
    await fetchMobileConfig({ ...ravi, id: 'u2' }, null);
    await fetchMobileConfig(ravi, town);
    expect(sent()).toEqual([['none', undefined], ['town', undefined], ['none', undefined], ['none', undefined], ['town', '"2"']]);
  });

  it('are read whole when an answer comes without them', async () => {
    mocks.get.mockResolvedValueOnce(whole(1)).mockResolvedValueOnce({ status: 200, data: '', headers: {} }).mockResolvedValueOnce(whole(1));
    await fetchMobileConfig(ravi, null);
    expect(await fetchMobileConfig(ravi, null)).toEqual(settings(1));
    expect(sent().at(-1)).toEqual(['none', undefined]);
  });

  it('are kept apart by person, shop and company, with the shop in the place where the queue looks for it', () => {
    expect(mobileConfigKey(ravi, town)).toEqual(['mobile-config', 'u1', 'town', 'A']);
    const keys = [mobileConfigKey(ravi, null), mobileConfigKey(ravi, town), mobileConfigKey({ ...ravi, companyId: 'B' }, null), mobileConfigKey({ ...ravi, id: 'u2' }, null)];
    expect(new Set(keys.map((key) => JSON.stringify(key))).size).toBe(4);
  });
});
