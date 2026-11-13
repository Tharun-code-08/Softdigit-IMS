import { describe, expect, it } from 'vitest';
import { DRAFT_MAX_AGE_MS, clearDraft, draftKey, loadDraft, saveDraft, type DraftStorage } from './form-draft';

function memoryStorage() {
  const data = new Map<string, string>();
  const storage: DraftStorage = {
    getItem: async (key) => data.get(key) ?? null,
    setItem: async (key, value) => {
      data.set(key, value);
    },
    removeItem: async (key) => {
      data.delete(key);
    },
  };
  return { data, storage };
}

describe('form drafts', () => {
  it('scopes the key to the form and the signed-in user', () => {
    expect(draftKey('goods-issue', 'u1')).toBe('form-draft:goods-issue:u1');
    expect(draftKey('goods-issue', null)).toBeNull();
  });

  it('round-trips a saved draft', async () => {
    const { storage } = memoryStorage();
    await saveDraft(storage, 'k', { lines: [{ productId: 'p', quantity: '2' }] });
    expect(await loadDraft(storage, 'k')).toEqual({ lines: [{ productId: 'p', quantity: '2' }] });
  });

  it('returns nothing when there is no draft', async () => {
    const { storage } = memoryStorage();
    expect(await loadDraft(storage, 'missing')).toBeNull();
  });

  it('drops and removes drafts older than a week', async () => {
    const { storage, data } = memoryStorage();
    await saveDraft(storage, 'k', { a: 1 }, 1_000);
    expect(await loadDraft(storage, 'k', 1_000 + DRAFT_MAX_AGE_MS - 1)).toEqual({ a: 1 });
    expect(await loadDraft(storage, 'k', 1_000 + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(data.has('k')).toBe(false);
  });

  it('ignores damaged or foreign data instead of throwing', async () => {
    const { storage, data } = memoryStorage();
    data.set('broken', '{not json');
    data.set('foreign', JSON.stringify({ something: 'else' }));
    expect(await loadDraft(storage, 'broken')).toBeNull();
    expect(await loadDraft(storage, 'foreign')).toBeNull();
    expect(data.has('foreign')).toBe(false);
  });

  it('clearDraft removes the draft', async () => {
    const { storage, data } = memoryStorage();
    await saveDraft(storage, 'k', { a: 1 });
    await clearDraft(storage, 'k');
    expect(data.has('k')).toBe(false);
  });
});
