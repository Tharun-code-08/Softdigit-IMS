import { hashKey, hydrate, QueryClient } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@/store/authStore';
import { openCopy, signCopy } from './kept-copy';

const ravi: AuthUser = { id: 'u1', email: null, name: 'Ravi', role: 'OWNER', shopId: null, permissions: [], companyId: 'A' };

function copyOf(queries: Array<[readonly unknown[], unknown]>): PersistedClient {
  const client = new QueryClient();
  for (const [queryKey, data] of queries) client.setQueryData(queryKey, data, { updatedAt: 1 });
  const all = client.getQueryCache().getAll().map(({ queryKey, queryHash, state }) => ({ queryKey, queryHash, state, dehydratedAt: 1 }));
  // As it comes back from the phone.
  return JSON.parse(JSON.stringify({ timestamp: 1, buster: '', clientState: { mutations: [], queries: all } })) as PersistedClient;
}
const products: [readonly unknown[], unknown] = [['products', 'list', {}], [{ id: 'p1' }]];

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
