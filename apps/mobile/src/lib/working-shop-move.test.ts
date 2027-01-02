import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ kept: new Map<string, string>() }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => h.kept.get(key) ?? null,
    setItem: async (key: string, value: string) => void h.kept.set(key, value),
    removeItem: async (key: string) => void h.kept.delete(key),
    getAllKeys: async () => [...h.kept.keys()],
  },
}));
vi.mock('@/api/client', () => ({ api: {} }));
vi.mock('@/lib/query-client', async () => {
  const { QueryClient } = await import('@tanstack/react-query');
  return { queryClient: new QueryClient() };
});

import { mobileConfigKey, type MobileConfig } from '@/hooks/use-mobile-config';
import { rulesToSaveUnder } from '@/lib/offline-queue';
import { queryClient } from '@/lib/query-client';
import { workCopy } from '@/lib/work-copy-store';
import type { ShopChoice } from '@/lib/working-shop';
import { moveToShop, watchChosenShop } from './working-shop-move';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { currentChoice, useWorkingShopStore } from '@/store/workingShopStore';

const shop = (id: string) => ({ id, shopNumber: id, shopName: `${id} shop` });
const user: AuthUser = { id: 'u1', email: null, name: 'Ravi', role: 'SALES', permissions: [], companyId: 'A', shopId: 'main', homeShopId: 'main', shops: [shop('main'), shop('town')] };
const town: ShopChoice = { shopId: 'town', across: false, name: 'town shop' };
const settings = (version: number) => ({ version, modules: {} }) as MobileConfig;
const settingsOf = (choice: ShopChoice | null, of = user) => queryClient.getQueryData<MobileConfig>(mobileConfigKey(of, choice));
const signIn = (of: AuthUser) => useAuthStore.getState().setSession('a', 'r', of);

beforeEach(() => {
  vi.useFakeTimers();
  queryClient.clear();
  h.kept.clear();
  useWorkingShopStore.getState().clear();
  signIn(user);
});
afterEach(() => vi.useRealTimers());

describe('going on in another shop', () => {
  it('takes effect at once, and is kept for the next time', () => {
    moveToShop(user, town);
    expect(currentChoice(user)).toEqual(town);
    expect(h.kept.get('working-shop:A:u1')).toBe(JSON.stringify(town));
  });

  it('has settings also where those of the shop were never read, and reads them anew', () => {
    queryClient.setQueryData(mobileConfigKey(user, null), settings(1));
    moveToShop(user, town);
    expect(settingsOf(town)).toEqual(settings(1));
    const state = (choice: ShopChoice | null) => queryClient.getQueryState(mobileConfigKey(user, choice));
    expect(state(town)?.dataUpdatedAt).toBe(0);
    // A document that is saved now goes out under settings that were read, and not under borrowed ones.
    const kept = [town, null].map((choice) => ({ shopId: choice?.shopId ?? 'main', readAt: state(choice)?.dataUpdatedAt ?? 0, config: settingsOf(choice) }));
    expect(rulesToSaveUnder(kept)?.shopId).toBe('main');
  });

  it('leaves settings that the shop has of its own', () => {
    queryClient.setQueryData(mobileConfigKey(user, town), settings(2));
    queryClient.setQueryData(mobileConfigKey(user, null), settings(1));
    moveToShop(user, town);
    expect(settingsOf(town)).toEqual(settings(2));
    expect(queryClient.getQueryState(mobileConfigKey(user, town))?.dataUpdatedAt).toBeGreaterThan(0);
  });

  it('reads the rest anew only once the pages ask for the new shop', () => {
    queryClient.setQueryData(['sales-orders', 'list', {}], []);
    const isOld = () => queryClient.getQueryState(['sales-orders', 'list', {}])?.isInvalidated;
    moveToShop(user, town);
    expect(isOld()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(isOld()).toBe(true);
  });
});

describe('another home shop, given by the office', () => {
  const moved = { ...user, shopId: 'town', homeShopId: 'town' };

  it('has settings at once for somebody who has chosen no shop, which are read anew', () => {
    queryClient.setQueryData(mobileConfigKey(user, null), settings(1));
    const say = vi.fn();
    const stop = watchChosenShop(say);
    signIn(moved);
    expect(settingsOf(null, moved)).toEqual(settings(1));
    expect(queryClient.getQueryState(mobileConfigKey(moved, null))?.dataUpdatedAt).toBe(0);
    expect(say).not.toHaveBeenCalled();
    stop();
  });

  it('lends nothing to somebody else, nor to another company', () => {
    queryClient.setQueryData(mobileConfigKey(user, null), settings(1));
    const stop = watchChosenShop(vi.fn());
    signIn({ ...moved, companyId: 'B' });
    expect(settingsOf(null, { ...moved, companyId: 'B' })).toBeUndefined();
    signIn({ ...moved, id: 'u2' });
    expect(settingsOf(null, { ...moved, id: 'u2' })).toBeUndefined();
    stop();
  });
});

describe('a shop that is taken away', () => {
  const withoutTown = { ...user, shops: [shop('main')] };

  it('is left at the next renewal of the sign-in, and said once', () => {
    moveToShop(user, town);
    const say = vi.fn();
    const stop = watchChosenShop(say);
    expect(say).not.toHaveBeenCalled();
    signIn(withoutTown);
    expect(say.mock.calls).toEqual([['You can’t work in town shop any more. Now in main shop.']]);
    expect(currentChoice(withoutTown)).toEqual({ shopId: 'main', across: false, name: 'main shop' });
    signIn({ ...withoutTown });
    expect(say).toHaveBeenCalledTimes(1);
    stop();
  });

  it('takes the work copy along, which has the orders and the stock of that shop', async () => {
    await workCopy.open();
    await workCopy.put('suppliers', [], workCopy.begin());
    moveToShop(user, town);
    const stop = watchChosenShop(vi.fn());
    expect(workCopy.get('suppliers')).toBeDefined();
    signIn(withoutTown);
    expect(workCopy.get('suppliers')).toBeUndefined();
    stop();
  });

  it('is also noticed when the app opens without it', () => {
    moveToShop(user, town);
    signIn(withoutTown);
    const say = vi.fn();
    watchChosenShop(say)();
    expect(say).toHaveBeenCalledTimes(1);
  });

  it('says nothing to somebody else', () => {
    moveToShop(user, town);
    const say = vi.fn();
    const stop = watchChosenShop(say);
    signIn({ ...withoutTown, id: 'u2' });
    signIn({ ...withoutTown, companyId: 'B' });
    expect(say).not.toHaveBeenCalled();
    stop();
  });
});
