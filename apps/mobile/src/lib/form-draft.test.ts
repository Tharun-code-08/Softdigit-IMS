import { describe, expect, it } from 'vitest';
import { DRAFT_MAX_AGE_MS, clearDraft, draftKey, loadDraft, readDraft, saveDraft, takesEarlierDraft, type DraftStorage } from './form-draft';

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
  it('scopes the key to the company, the form and the signed-in user', () => {
    expect(draftKey('goods-issue', { id: 'u1', companyId: 'c1' })).toBe('form-draft:c1:goods-issue:u1');
    expect(draftKey('goods-issue', { id: 'u1', companyId: 'c2' })).toBe('form-draft:c2:goods-issue:u1');
    expect(draftKey('goods-issue', null)).toBeNull();
  });

  it('moves a draft an earlier version kept, once, to the company that opens the form', async () => {
    const { storage, data } = memoryStorage();
    await saveDraft(storage, 'form-draft:credit-note:inv-1:u1', { reason: 'x' });
    expect(await loadDraft(storage, draftKey('credit-note:inv-1', { id: 'u1', companyId: 'c1' })!)).toEqual({ reason: 'x' });
    expect([...data.keys()]).toEqual(['form-draft:c1:credit-note:inv-1:u1']);
    expect(await loadDraft(storage, draftKey('credit-note:inv-1', { id: 'u1', companyId: 'c2' })!)).toBeNull();
  });

  it('leaves an earlier draft where it is for the company it belongs to', async () => {
    const { storage, data } = memoryStorage();
    await saveDraft(storage, 'form-draft:invoice-new:u1', { shopId: 'shop-a' });
    const inCompany = (company: string, shops: string[]) => {
      const key = draftKey('invoice-new', { id: 'u1', companyId: company })!;
      return loadDraft(storage, key, Date.now(), (kept) => takesEarlierDraft(key, kept, { workspaces: 2, shopIds: async () => shops }));
    };
    expect(await inCompany('b', ['shop-b'])).toBeNull();
    expect([...data.keys()]).toEqual(['form-draft:invoice-new:u1']);
    expect(await inCompany('a', ['shop-a'])).toEqual({ shopId: 'shop-a' });
    expect([...data.keys()]).toEqual(['form-draft:a:invoice-new:u1']);
  });

  it('leaves an earlier draft alone when the form was filled in while the shops were read', async () => {
    const { storage, data } = memoryStorage();
    await saveDraft(storage, 'form-draft:invoice-new:u1', { shopId: 'shop-a' });
    const key = draftKey('invoice-new', { id: 'u1', companyId: 'a' })!;
    let typed = false;
    const shopIds = async () => {
      typed = true;
      return ['shop-a'];
    };
    expect(await loadDraft(storage, key, Date.now(), (kept) => takesEarlierDraft(key, kept, { workspaces: 2, shopIds, filled: () => typed }))).toBeNull();
    expect([...data.keys()]).toEqual(['form-draft:invoice-new:u1']);
  });

  it('takes an earlier draft that can only be the open company’s, without reading the shops', async () => {
    const shopIds = async () => {
      throw new Error('Not asked');
    };
    expect(await takesEarlierDraft('form-draft:c1:invoice-new:u1', {}, { workspaces: 1, shopIds })).toBe(true);
    expect(await takesEarlierDraft('form-draft:c1:credit-note:inv-1:u1', {}, { workspaces: 2, shopIds })).toBe(true);
  });

  it('keeps an earlier draft back when nothing says whose it is', async () => {
    const person = { workspaces: 2, shopIds: async () => null };
    expect(await takesEarlierDraft('form-draft:c1:stock-transfer-new:u1', { fromShopId: 'shop-a' }, person)).toBe(false);
    expect(await takesEarlierDraft('form-draft:c1:invoice-new:u1', { shopId: '' }, person)).toBe(false);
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

it('a draft says when it was written last', async () => {
  const { storage } = memoryStorage();
  const at = Date.parse('2026-12-31T05:12:00Z');
  await saveDraft(storage, 'form-draft:c1:sales-order-new:u1', { remarks: 'Call first' }, at);
  expect(await readDraft(storage, 'form-draft:c1:sales-order-new:u1', at + 1000)).toEqual({ data: { remarks: 'Call first' }, savedAt: at });
  expect(await readDraft(storage, 'form-draft:c1:sales-order-new:u1', at + DRAFT_MAX_AGE_MS + 1)).toBeNull();
  expect(await readDraft(storage, 'form-draft:c1:other:u1', at)).toBeNull();
});
