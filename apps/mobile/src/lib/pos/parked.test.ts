import { describe, expect, it } from 'vitest';
import { readRecord, saveRecordKey } from '@/lib/save-once';
import { parkedForm, parkedForms, parkSale } from './parked';

function memory() {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: async (k: string) => kept.get(k) ?? null,
    setItem: async (k: string, v: string) => void kept.set(k, v),
    removeItem: async (k: string) => void kept.delete(k),
  };
}

describe('parked sales', () => {
  it('keeps the sale where the shared saver reads it, and lists only this person’s', async () => {
    const storage = memory();
    const record = { v: 1 as const, key: 'k-1', body: { total: 10 }, firstSentAt: 1000 };
    expect(await parkSale(storage, 'co', 'u1', record)).toBe(true);
    expect(await readRecord(storage, saveRecordKey('co', 'u1', parkedForm('k-1'))!, 2000)).toEqual(record);
    const all = [...storage.kept.keys(), 'save-once:co:u1:pos-sale', saveRecordKey('co', 'u2', parkedForm('k-2'))!];
    expect(parkedForms(all, 'co', 'u1')).toEqual(['pos-parked:k-1']);
  });

  it('says so when the phone cannot keep it', async () => {
    const full = { ...memory(), setItem: async () => Promise.reject(new Error('full')) };
    expect(await parkSale(full, 'co', 'u1', { v: 1, key: 'k', body: {}, firstSentAt: 0 })).toBe(false);
    expect(await parkSale(memory(), 'co', undefined, { v: 1, key: 'k', body: {}, firstSentAt: 0 })).toBe(false);
  });
});
