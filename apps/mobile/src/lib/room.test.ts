import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  /** How many letters fit. */
  most: Infinity,
  isStuck: false,
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => h.stored.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      const others = [...h.stored].reduce((sum, [name, text]) => sum + (name === key ? 0 : text.length), 0);
      if (others + value.length > h.most) throw new Error('database or disk is full (code 13 SQLITE_FULL)');
      h.stored.set(key, value);
    },
    removeItem: async (key: string) => {
      if (h.isStuck) throw new Error('database is locked');
      h.stored.delete(key);
    },
    getAllKeys: async () => [...h.stored.keys()],
  },
}));

import { productKeys } from '@/lib/query-keys';
import { queryClient } from '@/lib/query-client';
import { keepWork, NO_ROOM_WORDS, workStorage } from './room';

beforeEach(() => {
  h.stored.clear();
  h.most = 100;
  h.isStuck = false;
  queryClient.clear();
});

describe('work that is nowhere else', () => {
  it('takes the room of the copies of what was read, and nothing else goes', async () => {
    h.stored.set('ims-query-cache', 'x'.repeat(40));
    h.stored.set('work-copy:A:products:u1', 'x'.repeat(20));
    h.stored.set('count-sheet:A:c1:u1', 'x'.repeat(20));
    h.stored.set('form-draft:c:invoice-new:u1', 'typed');
    queryClient.setQueryData(productKeys.detail('p1'), { id: 'p1' });
    await workStorage.setItem('warehouse-intents-v1', 'y'.repeat(60));
    expect([...h.stored.keys()]).toEqual(['form-draft:c:invoice-new:u1', 'warehouse-intents-v1']);
    // What the open pages show is still in the memory.
    expect(queryClient.getQueryData(productKeys.detail('p1'))).toEqual({ id: 'p1' });
  });

  it('leaves the copy alone while there is room', async () => {
    h.stored.set('ims-query-cache', 'x'.repeat(20));
    await workStorage.setItem('warehouse-intents-v1', 'y'.repeat(60));
    expect(h.stored.has('ims-query-cache')).toBe(true);
  });

  it('is not written in part, and the person is told what to do, when there is no room even so', async () => {
    h.stored.set('warehouse-intents-v1', 'before');
    await expect(workStorage.setItem('warehouse-intents-v1', 'y'.repeat(200))).rejects.toThrow(NO_ROOM_WORDS);
    expect(await workStorage.getItem('warehouse-intents-v1')).toBe('before');
  });

  it('is tried once more also when the copy cannot be taken away', async () => {
    h.isStuck = true;
    const write = vi.fn(async () => 'written').mockRejectedValueOnce(new Error('full'));
    expect(await keepWork(write)).toBe('written');
    expect(write).toHaveBeenCalledTimes(2);
  });
});
