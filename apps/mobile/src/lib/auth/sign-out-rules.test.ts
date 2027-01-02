import { describe, expect, it } from 'vitest';
import { heldWords, holdsUnconfirmedSave, isHeld, isPersonalCacheEntry, lookFirstWords, NOT_READ, NOT_READ_WORDS, planStoredWork, removedAtSignOut, signOutWords, storedKind, type HeldWork } from './sign-out-rules';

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
      { owner: 'u1:shop', state: 'pending' as const },
      { owner: 'u1:organization', state: 'conflict' as const },
      { owner: 'u1:shop', state: 'done' as const },
      { owner: 'u2:shop', state: 'pending' as const },
    ];
    expect(rows.filter((r) => removedAtSignOut(r, 'u1', 'keep'))).toEqual([rows[2]]);
    expect(rows.filter((r) => removedAtSignOut(r, 'u1', 'delete'))).toEqual([rows[0], rows[1], rows[2]]);
  });

  it('warns about what the server may have already', () => {
    expect(lookFirstWords({ unconfirmed: 0, maybeThere: 2 })).toContain('may already be on the server');
    expect(lookFirstWords({ unconfirmed: 1, maybeThere: 0 })).toContain('may already be on the server');
    expect(lookFirstWords({ unconfirmed: 0, maybeThere: 0 })).toBe('');
  });

  it('says what is held', () => {
    const documents = (count: number) => ({ id: 'documents', one: 'document', many: 'documents', count });
    const steps = { id: 'crm', one: 'thing from the CRM', many: 'things from the CRM', count: 2 };
    expect(heldWords({ all: [], unconfirmed: 0 })).toBe('');
    expect(heldWords({ all: [documents(1)], unconfirmed: 0 })).toBe('1 document not sent yet');
    expect(heldWords({ all: [documents(2)], unconfirmed: 1 })).toBe('2 documents not sent yet, and 1 save without an answer');
    expect(heldWords({ all: [documents(1), steps], unconfirmed: 0 })).toBe('1 document and 2 things from the CRM not sent yet');
    expect([NOT_READ, { ...NOT_READ, all: [steps] }, { ...NOT_READ, unconfirmed: 1 }].map(isHeld)).toEqual([false, true, true]);
  });

  it('asks with what goes, what can be kept and what waits in another company', () => {
    const held = (more: Partial<HeldWork>): HeldWork => ({ ...NOT_READ, isWhole: true, ...more });
    const all = [{ id: 'documents', one: 'document', many: 'documents', count: 2 }];
    const kept = 'This phone has 2 documents not sent yet. What you keep waits here until you sign in again. Other drafts and downloaded files are removed.';
    const offline = 'You’re offline, so nothing can be sent now.';
    expect(signOutWords(held({}), false)).toBe('Your drafts and downloaded files are removed from this phone.');
    expect([signOutWords(held({ all }), true), signOutWords(held({ all }), false)]).toEqual([kept, `${kept} ${offline}`]);
    expect(signOutWords(held({ all, elsewhere: 1 }), false)).toBe(`${kept} ${offline} Of what is not sent yet, 1 waits in another workspace and is sent after switching there.`);
    // With a signal nothing of it could be sent either.
    expect(signOutWords(held({ all, elsewhere: 2 }), false)).toBe(`${kept} Of what is not sent yet, 2 wait in another workspace and are sent after switching there.`);
  });

  it('says at once when not all could be read, whether or not something else is held', () => {
    for (const work of [NOT_READ, { ...NOT_READ, unconfirmed: 1 }]) expect(signOutWords(work, true).endsWith(NOT_READ_WORDS)).toBe(true);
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
    // As the phone's own parts write them: scanned pages, photos made smaller, files shared with the app. And the files of comments.
    expect(['DocumentScanner', 'ImageManipulator', 'expo-sharing', 'comment-files'].filter((name) => !isPersonalCacheEntry(name, true))).toEqual([]);
    expect(isPersonalCacheEntry('sentry', true)).toBe(false);
    expect(isPersonalCacheEntry('image_manager_disk_cache', true)).toBe(false);
    expect(isPersonalCacheEntry('index.bin', false)).toBe(false);
  });
});
