import { describe, expect, it } from 'vitest';
import { elsewhereRows, heldWords, holdsUnconfirmedSave, isPersonalCacheEntry, lookFirstWords, maybeThereRows, planStoredWork, removedAtSignOut, storedKind, unsentNoun, unsentRows } from './sign-out-rules';

const draft = (data: object) => JSON.stringify({ v: 1, savedAt: 1, data });

describe('what a sign-out finds on the phone', () => {
  it("knows this person's keys, whatever the form is called", () => {
    expect(storedKind('form-draft:goods-issue:u1', 'u1')).toBe('draft');
    expect(storedKind('form-draft:credit-note:inv-1:u1', 'u1')).toBe('draft');
    expect(storedKind('record-payment:u1:customer:inv-1', 'u1')).toBe('draft');
    expect(storedKind('working-shop:company:u1', 'u1')).toBe('draft');
    expect(storedKind('recent-picks:company:customer:u1', 'u1')).toBe('draft');
    expect(storedKind('working-shop:u1:u2', 'u1')).toBeNull();
    expect(storedKind('save-once:company:u1:payment:customer:inv-1', 'u1')).toBe('save');
    // A till sale set aside is a save without an answer too.
    expect(storedKind('save-once:company:u1:pos-parked:m-pos-1', 'u1')).toBe('save');
    expect(storedKind('form-draft:goods-issue:u2', 'u1')).toBeNull();
    expect(storedKind('record-payment:u2:customer:u1', 'u1')).toBeNull();
    expect(storedKind('save-once:company:u2:payment:u1', 'u1')).toBeNull();
    expect(storedKind('ims-query-cache', 'u1')).toBeNull();
    expect(storedKind('warehouse-intents-v1', 'u1')).toBeNull();
  });

  it('keeps apart the forms that stand for a save without an answer', () => {
    expect(holdsUnconfirmedSave(draft({ unconfirmed: true, key: 'k' }))).toBe(true);
    expect(holdsUnconfirmedSave(draft({ unconfirmed: false }))).toBe(false);
    expect(holdsUnconfirmedSave('not json')).toBe(false);
    expect(holdsUnconfirmedSave(null)).toBe(false);
    const work = planStoredWork(
      [
        ['form-draft:invoice-new:u1', draft({ unconfirmed: true })],
        ['form-draft:quotation-new:u1', draft({ unconfirmed: false })],
        ['save-once:c:u1:invoice-new', '{}'],
        ['form-draft:invoice-new:u2', draft({})],
      ],
      'u1',
    );
    expect(work).toEqual({ drafts: ['form-draft:quotation-new:u1'], unconfirmed: ['form-draft:invoice-new:u1', 'save-once:c:u1:invoice-new'] });
  });

  it('removes sent rows always and unsent ones only when asked', () => {
    const rows = [
      { owner: 'u1:shop', state: 'pending' },
      { owner: 'u1:organization', state: 'conflict' },
      { owner: 'u1:shop', state: 'done' },
      { owner: 'u2:shop', state: 'pending' },
    ];
    expect(unsentRows(rows, 'u1')).toBe(2);
    expect(rows.filter((r) => removedAtSignOut(r, 'u1', 'keep'))).toEqual([rows[2]]);
    expect(rows.filter((r) => removedAtSignOut(r, 'u1', 'delete'))).toEqual([rows[0], rows[1], rows[2]]);
  });

  it('warns about rows the server may hold, and knows which wait in another company', () => {
    const rows = [
      { owner: 'u1:shop', state: 'pending', unanswered: true, companyId: 'c1' },
      { owner: 'u1:shop', state: 'pending', documentId: 'd1', companyId: 'c2' },
      { owner: 'u1:shop', state: 'pending', companyId: 'c2' },
      { owner: 'u1:shop', state: 'done', documentId: 'd2', companyId: 'c2' },
    ];
    expect(maybeThereRows(rows, 'u1')).toBe(2);
    expect(elsewhereRows(rows, 'u1', 'c1')).toBe(2);
    expect(lookFirstWords({ unsent: 3, unconfirmed: 0, maybeThere: 2 })).toContain('may already be on the server');
    expect(lookFirstWords({ unsent: 3, unconfirmed: 0 })).toBe('');
  });

  it('says what is held', () => {
    expect(heldWords({ unsent: 0, unconfirmed: 0 })).toBe('');
    expect(heldWords({ unsent: 1, unconfirmed: 0 })).toBe('1 document not sent yet');
    expect(heldWords({ unsent: 2, unconfirmed: 1 })).toBe('2 documents not sent yet and 1 save without an answer');
    // Of the three, two are calls or notes of the CRM.
    expect(heldWords({ unsent: 3, unconfirmed: 0, steps: 2 })).toBe('3 things not sent yet');
    expect([unsentNoun({}), unsentNoun({ steps: 0 }), unsentNoun({ steps: 1 })]).toEqual(['document', 'document', 'thing']);
  });

  it('clears business papers and photos from the cache, and leaves the rest', () => {
    expect(isPersonalCacheEntry('INV-1.pdf', false)).toBe(true);
    expect(isPersonalCacheEntry('photo.JPG', false)).toBe(true);
    // Files for the PF portal, and all payslips of a month.
    expect(isPersonalCacheEntry('pf-2027-01.txt', false)).toBe(true);
    expect(isPersonalCacheEntry('payslips-2027-01.zip', false)).toBe(true);
    expect(isPersonalCacheEntry('Print', true)).toBe(true);
    expect(isPersonalCacheEntry('ImagePicker', true)).toBe(true);
    expect(isPersonalCacheEntry('hr-files', true)).toBe(true);
    expect(isPersonalCacheEntry('http-cache', true)).toBe(true);
    expect(isPersonalCacheEntry('sentry', true)).toBe(false);
    expect(isPersonalCacheEntry('image_manager_disk_cache', true)).toBe(false);
    expect(isPersonalCacheEntry('index.bin', false)).toBe(false);
  });
});
