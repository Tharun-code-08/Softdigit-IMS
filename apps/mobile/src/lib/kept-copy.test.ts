import { hashKey, hydrate, QueryClient } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@/store/authStore';
import { textBytes } from '@/lib/text-mark';
import { openCopy, signCopy, worthKeeping, writtenText } from './kept-copy';

const ravi: AuthUser = { id: 'u1', email: null, name: 'Ravi', role: 'OWNER', shopId: null, permissions: [], companyId: 'A' };

function copyOf(queries: Array<[readonly unknown[], unknown]>): PersistedClient {
  const client = new QueryClient();
  for (const [queryKey, data] of queries) client.setQueryData(queryKey, data, { updatedAt: 1 });
  const all = client.getQueryCache().getAll().map(({ queryKey, queryHash, state }) => ({ queryKey, queryHash, state, dehydratedAt: 1 }));
  // As it comes back from the phone.
  return JSON.parse(JSON.stringify({ timestamp: 1, buster: '', clientState: { mutations: [], queries: all } })) as PersistedClient;
}
const products: [readonly unknown[], unknown] = [['products', 'list', {}], [{ id: 'p1' }]];

describe('what of it is worth writing', () => {
  const DAY = 24 * 60 * 60_000;
  const settings: [readonly unknown[], unknown] = [['mobile-config', 'u1', 'town', 'A'], { version: 1 }];
  const lists: Array<[readonly unknown[], unknown]> = [products, [['products', 'list', { copy: true }], []], [['products', 'detail', 'p1'], {}], [['storage-locations', 'list', 'main'], []], [['dashboard'], {}], settings];
  const kindsIn = (copy: PersistedClient) => copy.clientState.queries.map(({ queryKey }) => queryKey.slice(0, 2).join(' '));

  it('leaves the lists of products to the work copy once that is on the phone, and not before', () => {
    const written = (hasProducts: boolean) => kindsIn(worthKeeping(copyOf(lists), { now: 1, hasProducts }));
    // The list that is made of the work copy itself is never written twice.
    expect(written(false)).toEqual(['products list', 'products detail', 'storage-locations list', 'dashboard', 'mobile-config u1']);
    expect(written(true)).toEqual(['products detail', 'storage-locations list', 'dashboard', 'mobile-config u1']);
  });

  it('is nothing older than a week, but for the settings, without which every page stays closed', () => {
    const at = (now: number) => kindsIn(worthKeeping(copyOf(lists), { now, hasProducts: false }));
    expect(at(1 + 7 * DAY)).toHaveLength(5);
    expect(at(2 + 7 * DAY)).toEqual(['mobile-config u1']);
  });

  it('stays small enough to be read back: what was read first goes first, and the settings never', () => {
    const copy = copyOf([settings, ...['old', 'new', 'newest'].map((name): [readonly unknown[], unknown] => [['dashboard', name], 'அ'.repeat(1_000)])]);
    copy.clientState.queries.forEach((query, index) => (query.state.dataUpdatedAt = index));
    const text = writtenText(copy, 7_500);
    expect(textBytes(text)).toBeLessThanOrEqual(7_500);
    expect(kindsIn(JSON.parse(text) as PersistedClient).sort()).toEqual(['dashboard new', 'dashboard newest', 'mobile-config u1']);
    expect(writtenText(copy, 100_000)).toBe(JSON.stringify(copy));
  });
});

describe('the copy of what was read', () => {
  it('opens for the person and the company that it was written for', () => {
    expect(openCopy(signCopy(copyOf([products]), ravi), ravi)).toEqual(copyOf([products]));
  });

  it.each([
    ['another person', { ...ravi, id: 'u2' }],
    ['the same person in another company', { ...ravi, companyId: 'B' }],
    ['nobody', null],
  ])('does not open for %s', (_who, user) => {
    expect(openCopy(signCopy(copyOf([products]), ravi), user)).toBeUndefined();
  });

  it('never opens when nobody was signed in as it was written', () => {
    expect(openCopy(signCopy(copyOf([products]), null), ravi)).toBeUndefined();
    expect(openCopy(signCopy(copyOf([products]), null), null)).toBeUndefined();
  });

  it('opens that of an earlier version for whoever is signed in, and its settings are found under the key of today', () => {
    const opened = openCopy(copyOf([products, [['mobile-config', 'u1', null], { version: 3 }]]), ravi);
    const client = new QueryClient();
    hydrate(client, opened?.clientState ?? {});
    expect(client.getQueryData(['products', 'list', {}])).toEqual([{ id: 'p1' }]);
    expect(client.getQueryData(['mobile-config', 'u1', null, 'A'])).toEqual({ version: 3 });
    expect(openCopy(copyOf([products]), null)).toBeUndefined();
  });

  it('has the settings read again, and leaves their key as it is', () => {
    const key = ['mobile-config', 'u1', 'town', 'A'];
    const [settings, list] = openCopy(signCopy(copyOf([[key, {}], products]), ravi), ravi)?.clientState.queries ?? [];
    expect(settings).toMatchObject({ queryKey: key, queryHash: hashKey(key), state: { isInvalidated: true } });
    expect(list.state.isInvalidated).toBe(false);
  });
});
