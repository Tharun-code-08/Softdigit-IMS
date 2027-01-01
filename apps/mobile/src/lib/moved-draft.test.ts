import { describe, expect, it } from 'vitest';
import { loadDraft, saveDraft } from './form-draft';
import { moveDraft } from './moved-draft';

const FROM = 'record-payment:u1:customer:i1';
const TO = 'form-draft:co1:payment:customer:i1:u1';
function storage(fails: 'setItem' | null = null) {
  const kept = new Map<string, string>();
  return {
    kept,
    getItem: async (key: string) => kept.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (fails === 'setItem' && key === TO) throw new Error('Full');
      kept.set(key, value);
    },
    removeItem: async (key: string) => void kept.delete(key),
  };
}
const typed = { amount: '500.00', date: '2027-01-01', method: 'UPI', reference: 'UTR1', remarks: '' };

describe('a draft of an earlier version', () => {
  it('is found by the form under its new name, and only there', async () => {
    const phone = storage();
    await saveDraft(phone, FROM, typed);
    await moveDraft(phone, FROM, TO);
    expect([...phone.kept.keys()]).toEqual([TO]);
    expect(await loadDraft(phone, TO)).toEqual(typed);
  });

  it('does not take the place of a newer one', async () => {
    const phone = storage();
    await saveDraft(phone, FROM, typed);
    await saveDraft(phone, TO, { ...typed, amount: '700.00' });
    await moveDraft(phone, FROM, TO);
    expect(await loadDraft(phone, TO)).toMatchObject({ amount: '700.00' });
    expect(phone.kept.has(FROM)).toBe(false);
  });

  it('is not lost when it cannot be moved', async () => {
    const phone = storage('setItem');
    await saveDraft(phone, FROM, typed);
    await moveDraft(phone, FROM, TO);
    expect(await loadDraft(phone, FROM)).toEqual(typed);
  });
});
