import { beforeEach, describe, expect, it, vi } from 'vitest';

const kept = vi.hoisted(() => new Map<string, string>());
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => kept.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void kept.set(key, value),
}));

import { documentsNews, noteDocumentsNews, takeDocumentsNews } from './documents-news';
import { setLastApp } from './last-app';

beforeEach(() => kept.clear());

describe('where "Transactions" has gone', () => {
  it('is told once to somebody who had an earlier version', async () => {
    await setLastApp('u1', 'inventory');
    await noteDocumentsNews('u1');
    expect([await takeDocumentsNews(), await takeDocumentsNews()]).toEqual([true, false]);
    // Nor when the app is opened again.
    await noteDocumentsNews('u1');
    expect(await takeDocumentsNews()).toBe(false);
  });

  it('waits until the tabs of Inventory are open', async () => {
    await setLastApp('u1', 'accounting');
    await noteDocumentsNews('u1');
    await noteDocumentsNews('u1');
    expect(await takeDocumentsNews()).toBe(true);
  });

  it('is not told on a new phone, also once an app was used on it', async () => {
    await noteDocumentsNews('u1');
    await setLastApp('u1', 'inventory');
    await noteDocumentsNews('u1');
    expect(await takeDocumentsNews()).toBe(false);
  });

  it('speaks of the "+" only to somebody who has it', () => {
    expect([documentsNews(true), documentsNews(false)]).toEqual(['Transactions is now Documents. Tap + to make something new.', 'Transactions is now Documents.']);
  });

  it('is looked up before the tabs ask', async () => {
    await setLastApp('u1', 'inventory');
    void noteDocumentsNews('u1');
    expect(await takeDocumentsNews()).toBe(true);
  });
});
